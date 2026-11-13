"""Read bounded XLSX cell values using the Python standard library; no macros/formulas execute."""
import csv, io, json, sys, zipfile, xml.etree.ElementTree as ET

library_mode = len(sys.argv) == 3
try:
    with zipfile.ZipFile(sys.argv[1]) as archive:
        if not library_mode and sum(item.file_size for item in archive.infolist()) > 25_000_000:
            raise ValueError('Excel解压后过大，请拆分资料')
        ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            root = ET.fromstring(archive.read('xl/sharedStrings.xml'))
            strings = [''.join(node.itertext()) for node in root.findall('m:si', ns)]
        sheets = sorted(name for name in archive.namelist() if name.startswith('xl/worksheets/sheet') and name.endswith('.xml'))
        if not library_mode and len(sheets) > 10:
            raise ValueError('最多支持10个工作表')
        output = io.StringIO()
        writer = csv.writer(output)
        row_count = 0
        for sheet in sheets:
            root = ET.fromstring(archive.read(sheet))
            for row in root.findall('.//m:sheetData/m:row', ns):
                values = {}
                for cell in row.findall('m:c', ns):
                    letters = ''.join(c for c in cell.get('r', '') if c.isalpha())
                    col = 0
                    for char in letters: col = col * 26 + ord(char.upper()) - 64
                    if col < 1: continue
                    value = cell.find('m:v', ns)
                    text = value.text if value is not None and value.text is not None else ''
                    if cell.get('t') == 's': text = strings[int(text)] if text else ''
                    if cell.get('t') == 'inlineStr': text = ''.join(cell.find('m:is', ns).itertext())
                    if not library_mode and col > 80:
                        if text.strip() or cell.find('m:f', ns) is not None:
                            raise ValueError('第80列之后仍有内容或公式（最多支持80列），请调整或拆分文件；未生成部分结果')
                        continue
                    values[col - 1] = text
                if values:
                    writer.writerow([values.get(i, '') for i in range(max(values) + 1)])
                    row_count += 1
                    if not library_mode and row_count > 500: raise ValueError('最多支持500行，请拆分资料')
        text = output.getvalue()
        if not library_mode and len(text) > 120_000: raise ValueError('文字过多，请拆分资料')
        if library_mode:
            with open(sys.argv[2], 'w', encoding='utf-8') as target:
                target.write(text)
        else:
            print(json.dumps({'text': text}, ensure_ascii=False))
except Exception as error:
    print(str(error) if isinstance(error, ValueError) else 'Excel无法读取，请确认是未加密的.xlsx文件', file=sys.stderr)
    sys.exit(1)
