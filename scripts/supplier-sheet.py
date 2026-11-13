"""Bounded, non-executing XLSX evidence extraction for supplier imports.

Writes local evidence only. The application applies a separate allowlist before
any model call. No workbook instructions, macros, external links or formulas run.
"""
import datetime as dt
import decimal
import hashlib
import json
import os
import posixpath
import re
import shutil
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'p': 'http://schemas.openxmlformats.org/package/2006/relationships',
      'x': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
      'a': 'http://schemas.openxmlformats.org/drawingml/2006/main'}
BUILTIN = {9: '0%', 10: '0.00%', 14: 'mm-dd-yy', 15: 'd-mmm-yy',
           16: 'd-mmm', 17: 'mmm-yy', 22: 'm/d/yy h:mm', 27: 'yyyy-mm-dd',
           30: 'm/d/yy', 36: 'yyyy-mm-dd', 50: 'yyyy-mm-dd', 57: 'yyyy-mm-dd'}

def resolve(base, target):
    target = target.replace('\\', '/')
    result = posixpath.normpath(target.lstrip('/') if target.startswith('/') else posixpath.join(posixpath.dirname(base), target))
    if result.startswith('../') or not result.startswith('xl/'):
        raise ValueError('Excel包含无效的内部引用')
    return result

def extract(source, destination):
    os.makedirs(destination, exist_ok=True)
    with zipfile.ZipFile(source) as archive:
        infos = archive.infolist()
        if len(infos) > 4000 or len({i.filename for i in infos}) != len(infos):
            raise ValueError('Excel文件项过多或重复')
        if sum(i.file_size for i in infos) > 768 * 1024 * 1024:
            raise ValueError('Excel解压后超过768MB，请拆分资料')
        if any(i.flag_bits & 1 for i in infos):
            raise ValueError('不支持加密Excel')
        xmls = [i for i in infos if i.filename.endswith(('.xml', '.rels'))]
        if sum(i.file_size for i in xmls) > 24 * 1024 * 1024 or any(i.file_size > 8 * 1024 * 1024 for i in xmls):
            raise ValueError('Excel表格文字过多，请拆分资料')
        names = set(archive.namelist())
        def xml(name):
            data = archive.read(name)
            if b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper():
                raise ValueError('Excel包含不支持的XML实体')
            return ET.fromstring(data)
        def rels(part):
            rel = posixpath.join(posixpath.dirname(part), '_rels', posixpath.basename(part) + '.rels')
            if rel not in names:
                return {}
            return {n.get('Id'): resolve(part, n.get('Target', '')) for n in xml(rel)
                    if n.get('TargetMode') != 'External'}
        strings = []
        if 'xl/sharedStrings.xml' in names:
            strings = [''.join(n.itertext()) for n in xml('xl/sharedStrings.xml').findall('m:si', NS)]
        formats = dict(BUILTIN)
        styles = [0]
        if 'xl/styles.xml' in names:
            style = xml('xl/styles.xml')
            formats.update({int(n.get('numFmtId')): n.get('formatCode', '') for n in style.findall('m:numFmts/m:numFmt', NS)})
            styles = [int(n.get('numFmtId', '0')) for n in style.findall('m:cellXfs/m:xf', NS)]
        workbook = xml('xl/workbook.xml')
        date1904 = workbook.find('m:workbookPr', NS)
        date1904 = date1904 is not None and date1904.get('date1904') in ('1', 'true')
        links = rels('xl/workbook.xml')
        sheet_nodes = workbook.findall('m:sheets/m:sheet', NS)
        if len(sheet_nodes) > 32:
            raise ValueError('最多支持32个工作表')
        images, image_paths, sheets, hidden = [], {}, [], []
        row_count = 0
        for number, spec in enumerate(sheet_nodes):
            sheet_name = spec.get('name', str(number + 1))
            if spec.get('state', 'visible') != 'visible':
                hidden.append(sheet_name)
                continue
            part = links.get(spec.get('{%s}id' % NS['r']))
            if not part:
                raise ValueError('Excel工作表引用不完整')
            root = xml(part)
            rows, cell_values = [], {}
            for node in root.findall('m:sheetData/m:row', NS):
                cells = []
                row_index = int(node.get('r', '0'))
                for cell in node.findall('m:c', NS):
                    address = cell.get('r', '')
                    if not re.fullmatch(r'[A-Z]{1,3}[1-9]\d{0,6}', address):
                        raise ValueError('Excel单元格地址无效')
                    letters = re.sub(r'\d', '', address)
                    col = 0
                    for char in letters:
                        col = col * 26 + ord(char) - 64
                    if col > 128:
                        if cell.find('m:v', NS) is not None:
                            raise ValueError('Excel超过128列，请拆分资料')
                        continue
                    value = cell.findtext('m:v', '', NS)
                    kind = cell.get('t', '')
                    if kind == 's':
                        value = strings[int(value)] if value else ''
                    elif kind == 'inlineStr':
                        inline = cell.find('m:is', NS)
                        value = ''.join(inline.itertext()) if inline is not None else ''
                    if not value:
                        continue
                    raw, displayed = value, value
                    style_index = int(cell.get('s', '0'))
                    fmt = formats.get(styles[style_index] if style_index < len(styles) else 0, '')
                    semantic_format = re.sub(r'"[^"]*"|\\.|\[[^\]]*\]', '', fmt).split(';')[0]
                    if kind not in ('s', 'inlineStr', 'str', 'b', 'e'):
                        try:
                            numeric = decimal.Decimal(value)
                            if '%' in semantic_format:
                                fraction = re.search(r'\.([0#]+)', semantic_format)
                                digits = len(fraction.group(1)) if fraction else 0
                                displayed = format(numeric * 100, '.%df' % digits) + '%'
                            elif re.search(r'[yd]', semantic_format, re.I):
                                serial = float(numeric)
                                if 0 <= serial <= 2958465:
                                    base = dt.datetime(1904, 1, 1) if date1904 else dt.datetime(1899, 12, 30)
                                    serial += 1 if not date1904 and 0 < serial < 60 else 0
                                    displayed = (base + dt.timedelta(days=serial)).isoformat(timespec='seconds').replace('T00:00:00', '')
                        except (ValueError, decimal.InvalidOperation, OverflowError):
                            pass
                    record = {'address': address, 'column': col, 'value': displayed, 'raw': raw, 'format': fmt}
                    if cell.find('m:f', NS) is not None:
                        record['cachedFormula'] = True
                    cells.append(record)
                    cell_values[address] = record
                if cells:
                    row_count += 1
                    if row_count > 5000:
                        raise ValueError('最多支持5000个非空行，请拆分资料')
                    rows.append({'row': row_index, 'cells': cells})
            merges = []
            for merge in root.findall('m:mergeCells/m:mergeCell', NS):
                ref = merge.get('ref', '')
                match = re.fullmatch(r'([A-Z]+)(\d+):([A-Z]+)(\d+)', ref)
                if match and match[1] == match[3] and int(match[4]) - int(match[2]) <= 200:
                    top = cell_values.get(match[1] + match[2])
                    if top:
                        merges.append({'column': top['column'], 'first': int(match[2]), 'last': int(match[4]), 'value': top['value'], 'address': top['address']})
            related = rels(part)
            for drawing in root.findall('m:drawing', NS):
                draw_part = related.get(drawing.get('{%s}id' % NS['r']))
                if not draw_part:
                    continue
                draw_links = rels(draw_part)
                for anchor in xml(draw_part):
                    start = anchor.find('x:from', NS)
                    if start is None:
                        continue
                    row = int(start.findtext('x:row', '0', NS)) + 1
                    column = int(start.findtext('x:col', '0', NS)) + 1
                    for blip in anchor.findall('.//a:blip', NS):
                        media = draw_links.get(blip.get('{%s}embed' % NS['r']))
                        if not media or media not in names:
                            continue
                        extension = posixpath.splitext(media)[1].lower()
                        if extension not in ('.jpg', '.jpeg', '.png', '.webp'):
                            continue
                        info = archive.getinfo(media)
                        if info.file_size > 32 * 1024 * 1024:
                            raise ValueError('单张Excel内嵌图片超过32MB，请压缩图片')
                        if media not in image_paths:
                            image_path = os.path.join(destination, hashlib.sha256(media.encode()).hexdigest()[:20] + extension)
                            with archive.open(media) as src, open(image_path, 'wb') as dst:
                                shutil.copyfileobj(src, dst, 1024 * 1024)
                            image_paths[media] = image_path
                        images.append({'id': 'img-' + str(len(images) + 1), 'sheet': sheet_name,
                                       'row': row, 'column': column, 'name': posixpath.basename(media),
                                       'path': image_paths[media]})
                        if len(images) > 500:
                            raise ValueError('最多支持500张关联图片，请拆分资料')
            sheets.append({'name': sheet_name, 'rows': rows, 'merges': merges})
        result = {'version': 'supplier-sheet-evidence.v1', 'sheets': sheets, 'images': images,
                  'skippedHiddenSheets': hidden, 'rowCount': row_count}
        with open(os.path.join(destination, 'evidence.json'), 'w', encoding='utf-8') as handle:
            json.dump(result, handle, ensure_ascii=False)
        return {'sheets': len(sheets), 'rows': row_count, 'images': len(images)}

if __name__ == '__main__':
    try:
        print(json.dumps(extract(sys.argv[1], sys.argv[2]), ensure_ascii=False))
    except Exception as error:
        print(str(error) if isinstance(error, ValueError) else 'Excel无法读取，请确认是未加密的.xlsx文件', file=sys.stderr)
        sys.exit(1)
