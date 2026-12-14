'use strict';

const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const spreadsheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeRelationshipNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNs = 'http://schemas.openxmlformats.org/package/2006';
const excelDayMs = 86400000;
const tripHeaders = ['Projekt', 'Abfahrt', 'Ankunft', 'Kilometer', 'Fahrtdauer', 'GPS-Status', 'Terminende', 'Zeit vor Ort'];

function zipChecksum(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      checksum = (checksum >>> 1) ^ (checksum & 1 ? 0xedb88320 : 0);
    }
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

// XLSX packages its XML files in a ZIP. Stored entries keep the export synchronous
// so the iPhone share sheet can open directly from the user's tap.
function spreadsheetZip(parts) {
  const encoder = new TextEncoder();
  const localRecords = [];
  const directoryRecords = [];
  let offset = 0;
  let directorySize = 0;

  for (const [path, xml] of Object.entries(parts)) {
    const name = encoder.encode(path);
    const data = encoder.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml);
    const checksum = zipChecksum(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true); // DOS date 1980-01-01
    local.setUint32(14, checksum, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    localRecords.push(local.buffer, name, data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 26), 6);
    central.setUint32(42, offset, true);
    directoryRecords.push(central.buffer, name);
    directorySize += central.byteLength + name.length;
    offset += local.byteLength + name.length + data.length;
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, directoryRecords.length / 2, true);
  end.setUint16(10, directoryRecords.length / 2, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new File([...localRecords, ...directoryRecords, end.buffer], 'cruiser-reiseabrechnung.xlsx', { type: xlsxMime });
}

function excelWallTime(timestamp) {
  const timeZoneOffsetMs = new Date(timestamp).getTimezoneOffset() * 60000;
  return (timestamp - timeZoneOffsetMs) / excelDayMs + 25569;
}

function xmlText(value) {
  return String(value)
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/_(?=x[\da-f]{4}_)/gi, '_x005F_')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function excelRow(values, row, styles = []) {
  const cells = values.map((value, col) => {
    if (value === null) return '';
    const address = String.fromCharCode(65 + col) + row;
    const style = styles[col] ?? 0;
    if (typeof value === 'number') return `<c r="${address}" s="${style}"><v>${value}</v></c>`;
    return `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
  }).join('');
  return `<row r="${row}">${cells}</row>`;
}

function tripGpsStatus(trip) {
  if (!trip.segments) return 'Nicht erfasst';
  const notes = [];
  if (trip.estimatedMeters) notes.push('Kurze GPS-Abschnitte geschätzt');
  if (trip.gaps) notes.push('GPS-Lücken');
  return notes.join(', ') || 'Erfasst';
}

function createTripWorkbook(trips) {
  const rows = [excelRow(tripHeaders, 1)];
  trips.forEach((trip, index) => {
    const kilometers = trip.segments ? Number((trip.meters / 1000).toFixed(1)) : null;
    const elapsed = excelDuration(trip.end - trip.start);
    const visitEnd = trip.visit?.end;
    rows.push(excelRow([trip.project, excelWallTime(trip.start), excelWallTime(trip.end),
      kilometers, elapsed, tripGpsStatus(trip),
      visitEnd == null ? null : excelWallTime(visitEnd),
      visitEnd == null ? null : excelDuration(visitEnd - trip.end)], index + 2, [0, 1, 1, 2, 3, 0, 1, 3]));
  });

  return spreadsheetZip({
    '[Content_Types].xml': `<Types xmlns="${packageNs}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`,
    '_rels/.rels': `<Relationships xmlns="${packageNs}/relationships">
      <Relationship Id="rId1" Type="${officeRelationshipNs}/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheetNs}" xmlns:r="${officeRelationshipNs}">
      <sheets><sheet name="Fahrten" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageNs}/relationships">
      <Relationship Id="rId1" Type="${officeRelationshipNs}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${officeRelationshipNs}/styles" Target="styles.xml"/>
    </Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${spreadsheetNs}">
      <numFmts count="3"><numFmt numFmtId="164" formatCode="dd.mm.yyyy hh:mm"/>
      <numFmt numFmtId="165" formatCode="[h]:mm:ss"/><numFmt numFmtId="166" formatCode="0.0"/></numFmts>
      <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
      <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
      <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
      <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
      <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
      <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${spreadsheetNs}">
      <cols><col min="1" max="1" width="36" customWidth="1"/><col min="2" max="3" width="22" customWidth="1"/>
      <col min="4" max="5" width="17" customWidth="1"/><col min="6" max="6" width="42" customWidth="1"/>
      <col min="7" max="8" width="22" customWidth="1"/></cols>
      <sheetData>${rows.join('')}</sheetData><autoFilter ref="A1:H${rows.length}"/>
    </worksheet>`
  });
}

function excelDuration(ms) {
  return Math.max(0, Math.floor(ms / 1000)) / 86400;
}
