'use client';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PIXELS = 16_000_000;
const MAX_EDGE = 1600;
const EXCLUDED = '[data-feedback-widget-dialog],.feedback-widget-overlay,[data-feedback-widget],.feedback-entry,[data-feedback-capture-exclude],.html2canvas-container';
const OMITTED = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'BASE', 'NOSCRIPT', 'TEMPLATE']);
const RESOURCE_PROPERTIES = ['background-image', 'mask-image', '-webkit-mask-image', 'border-image-source', 'list-style-image', 'content', 'filter', 'clip-path'];
const SECRET = /password|passcode|secret|token|session|credential|api[\s_-]*key|access[\s_-]*key|authorization|cookie|密码|密钥|会话/i;
const URL_PATTERN = /url\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^)]*))\s*\)/gi;
const CAPTURE_ERROR = '无法完整截取当前页面，请重试或手动上传截图。';

type CaptureOptions = {signal?: AbortSignal};
type Viewport = {width: number; height: number; x: number; y: number};

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('已取消截图', 'AbortError');
}

function resourceUrl(value: string): string | null {
  // CSS escapes are deliberately unsupported rather than interpreted as a different URL.
  if (!value || value.includes('\\')) return null;
  try {
    const url = new URL(value.trim(), document.baseURI);
    if (url.protocol === 'data:') return url.href;
    if (url.origin === location.origin && ['http:', 'https:', 'blob:'].includes(url.protocol)) return url.href;
  } catch { /* Invalid or non-local resources are never requested. */ }
  return null;
}

function urlsIn(value: string) {
  return [...value.matchAll(new RegExp(URL_PATTERN))].map(match => (match[1] ?? match[2] ?? match[3] ?? '').trim());
}

function isSensitive(element: Element) {
  const labels = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement ? [...element.labels || []].map(label => label.textContent).join(' ') : '';
  return element.matches('[data-feedback-capture-sensitive]') || SECRET.test([element.id, element.getAttribute('name'), element.getAttribute('autocomplete'), element.getAttribute('aria-label'), element.getAttribute('placeholder'), labels].join(' ')) || element instanceof HTMLInputElement && element.type === 'password';
}

function intersects(rect: DOMRect, viewport: Viewport, element?: Element | null) {
  let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
  let right = Math.min(viewport.width, rect.right), bottom = Math.min(viewport.height, rect.bottom);
  for (let parent = element?.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect();
    if (/hidden|clip|scroll|auto/.test(style.overflowX)) {left = Math.max(left, bounds.left); right = Math.min(right, bounds.right);}
    if (/hidden|clip|scroll|auto/.test(style.overflowY)) {top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom);}
  }
  return right > left && bottom > top;
}

function fontFamilies(value: string) {
  return value.split(',').map(family => family.trim().replace(/^['"]|['"]$/g, '').toLowerCase());
}

function stylesheetText(sheet: CSSStyleSheet, fonts: Set<string>, usedFamilies: Set<string>): string {
  let rules: CSSRuleList;
  try {rules = sheet.cssRules;} catch {throw new Error('当前页面包含无法安全读取的样式，请手动上传截图。');}
  return [...rules].map(rule => {
    if (rule.type === CSSRule.IMPORT_RULE) {
      const imported = rule as CSSImportRule;
      if (!imported.styleSheet || !resourceUrl(imported.href)) throw new Error('当前页面包含外部样式，请手动上传截图。');
      const text = stylesheetText(imported.styleSheet, fonts, usedFamilies);
      return imported.media.mediaText ? `@media ${imported.media.mediaText}{${text}}` : text;
    }
    if (rule.type === CSSRule.FONT_FACE_RULE) {
      const family = (rule as CSSFontFaceRule).style.getPropertyValue('font-family');
      // Keep every face variant for a used family: the browser may synthesize a
      // requested weight/style from another face. Unused poster fonts stay unloaded.
      if (!fontFamilies(family).some(name => usedFamilies.has(name))) return '';
      for (const value of urlsIn(rule.cssText)) {
        const url = resourceUrl(value);
        if (!url) throw new Error('当前页面使用外部字体，请手动上传截图。');
        fonts.add(url);
      }
    }
    return rule.cssText;
  }).join('\n');
}

async function within<T>(promise: Promise<T>, signal: AbortSignal, timeout = 8000): Promise<T> {
  checkAbort(signal);
  return new Promise<T>((resolve, reject) => {
    const finish = (action: () => void) => {clearTimeout(timer); signal.removeEventListener('abort', abort); action();};
    const abort = () => finish(() => reject(new DOMException('已取消截图', 'AbortError')));
    const timer = setTimeout(() => finish(() => reject(new Error('截图资源加载超时，请重试或手动上传截图。'))), timeout);
    signal.addEventListener('abort', abort, {once: true});
    promise.then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
  });
}

async function localResource(url: string, signal: AbortSignal) {
  if (url.startsWith('data:')) return url;
  // Do not follow a same-origin resource redirect into another host.
  const response = await fetch(url, {credentials: 'same-origin', redirect: 'error', signal, cache: 'force-cache'});
  if (!response.ok || Number(response.headers.get('content-length')) > 20 * 1024 * 1024) throw new Error(CAPTURE_ERROR);
  const blob = await response.blob();
  if (blob.size > 20 * 1024 * 1024) throw new Error(CAPTURE_ERROR);
  return within(new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(CAPTURE_ERROR));
    reader.onerror = () => reject(new Error(CAPTURE_ERROR));
    reader.readAsDataURL(blob);
  }), signal);
}

function createFrame(viewport: Viewport, signal: AbortSignal): Promise<HTMLIFrameElement> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('data-feedback-capture-exclude', '');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.style.cssText = `position:fixed;left:-100000px;top:0;width:${viewport.width}px;height:${viewport.height}px;border:0;visibility:hidden;pointer-events:none`;
    // This policy is active before any copied DOM is attached. All image/font bytes
    // are local data URLs; neither the snapshot nor html2canvas needs network access.
    frame.srcdoc = '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data: blob:; frame-src \'self\' about:; base-uri \'self\'; form-action \'none\'"></head><body></body></html>';
    const fail = (error: Error) => {clearTimeout(timer); signal.removeEventListener('abort', abort); frame.remove(); reject(error);};
    const abort = () => fail(new DOMException('已取消截图', 'AbortError'));
    const timer = setTimeout(() => fail(new Error(CAPTURE_ERROR)), 3000);
    signal.addEventListener('abort', abort, {once: true});
    frame.onload = () => {clearTimeout(timer); signal.removeEventListener('abort', abort); resolve(frame);};
    frame.onerror = () => fail(new Error(CAPTURE_ERROR));
    document.body.appendChild(frame);
  });
}

function toPng(canvas: HTMLCanvasElement, signal: AbortSignal) {
  return within(new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('截图编码失败，请重试或手动上传截图。')), 'image/png');
  }), signal);
}

/** Local DOM redraw of this tab's current viewport; no DOM/text is sent to an API. */
export async function captureFeedbackViewport({signal}: CaptureOptions = {}): Promise<File> {
  if (typeof window === 'undefined' || !document.body) throw new Error(CAPTURE_ERROR);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, {once: true});
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(abort, 20000);
  const captureSignal = controller.signal;
  let frame: HTMLIFrameElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    checkAbort(captureSignal);
    const {default: html2canvas} = await within(import('html2canvas-pro'), captureSignal);
    if (document.fonts?.ready) await within(document.fonts.ready, captureSignal, 3000);
    const viewport = {width: Math.max(1, Math.floor(innerWidth)), height: Math.max(1, Math.floor(innerHeight)), x: scrollX, y: scrollY};
    const required = new Set<Element>(), resources = new Set<string>(), fonts = new Set<string>(), usedFamilies = new Set<string>();
    for (const element of document.body.querySelectorAll('*')) {
      if (element.closest(EXCLUDED) || OMITTED.has(element.tagName)) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility !== 'visible' || !intersects(element.getBoundingClientRect(), viewport, element)) continue;
      for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) required.add(ancestor);
      for (const family of fontFamilies(style.fontFamily)) usedFamilies.add(family);
      for (const pseudo of ['::before', '::after']) {
        const generated = getComputedStyle(element, pseudo);
        if (generated.content !== 'none' && generated.content !== 'normal') for (const family of fontFamilies(generated.fontFamily)) usedFamilies.add(family);
      }
      if (isSensitive(element) || element.closest('[data-feedback-capture-sensitive]')) continue;
      if (['IFRAME', 'OBJECT', 'EMBED', 'VIDEO'].includes(element.tagName)) throw new Error('当前页面含不能安全截取的嵌入内容，请手动上传截图。');
      const imageUrl = element instanceof HTMLImageElement ? element.currentSrc || element.src : element instanceof SVGImageElement ? element.href.baseVal : '';
      for (const value of [imageUrl, ...RESOURCE_PROPERTIES.flatMap(property => urlsIn(style.getPropertyValue(property))), ...['::before', '::after'].flatMap(pseudo => RESOURCE_PROPERTIES.flatMap(property => urlsIn(getComputedStyle(element, pseudo).getPropertyValue(property))))].filter(Boolean)) {
        const url = resourceUrl(value);
        if (!url) throw new Error('当前页面含外部图片或素材，请手动上传截图。');
        resources.add(url);
      }
      if (element instanceof HTMLImageElement && (!element.complete || !element.naturalWidth)) throw new Error('页面图片尚未完整加载，请稍后重试或手动上传截图。');
    }
    const styles = [...document.styleSheets, ...document.adoptedStyleSheets].map(sheet => stylesheetText(sheet, fonts, usedFamilies)).join('\n');
    const images = new Set(resources);
    for (const font of fonts) resources.add(font);
    const resolved = new Map<string, string>();
    await within(Promise.all([...resources].map(async url => {resolved.set(url, await localResource(url, captureSignal));})), captureSignal);
    // v2.4 can swallow image-cache failures despite its onError option. Decode
    // every required image ourselves so an incomplete screenshot is not accepted.
    await within(Promise.all([...images].map(url => new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => image.naturalWidth ? resolve() : reject(new Error(CAPTURE_ERROR));
      image.onerror = () => reject(new Error('页面素材无法完整读取，请手动上传截图。'));
      image.src = resolved.get(url)!;
    }))), captureSignal);
    checkAbort(captureSignal);
    const safeCss = (value: string) => value.replace(new RegExp(URL_PATTERN), (_match, quoted: string | undefined, single: string | undefined, unquoted: string | undefined) => {
      const url = resourceUrl((quoted ?? single ?? unquoted ?? '').trim());
      return url && resolved.has(url) ? `url("${resolved.get(url)}")` : 'none';
    });
    frame = await createFrame(viewport, captureSignal);
    const snapshot = frame.contentDocument;
    if (!snapshot || !frame.contentWindow) throw new Error(CAPTURE_ERROR);
    const style = snapshot.createElement('style');
    style.textContent = safeCss(styles);
    snapshot.head.appendChild(style);
    let resourceFailure = false;
    snapshot.addEventListener('securitypolicyviolation', () => {resourceFailure = true;});
    snapshot.addEventListener('error', event => {if ((event.target as Node | null)?.nodeType === Node.ELEMENT_NODE) resourceFailure = true;}, true);
    const scrollers: [Element, Element][] = [];
    const copyAttributes = (source: Element, target: Element) => {
      for (const attribute of source.attributes) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith('on') || /^(src|srcset|srcdoc|href|xlink:href|action|formaction|poster|value|nonce|name|autocomplete|data-)/.test(name) && !/^data-(state|status|side|align|orientation|placeholder|disabled|highlighted|slot|radix-)/.test(name)) continue;
        if (/^(aria-label|aria-description|title)$/.test(name)) continue;
        const value = name === 'style' ? safeCss(attribute.value) : attribute.value;
        // React-created SVG xmlns attributes can have a null namespace. Passing
        // that null to setAttributeNS throws even though setAttribute is valid.
        if (attribute.namespaceURI) target.setAttributeNS(attribute.namespaceURI, attribute.name, value);
        else target.setAttribute(attribute.name, value);
      }
    };
    const clone = (source: Node): Node | null => {
      checkAbort(captureSignal);
      if (source.nodeType === Node.TEXT_NODE) {
        const range = document.createRange();
        range.selectNodeContents(source);
        return [...range.getClientRects()].some(rect => intersects(rect, viewport, source.parentElement)) ? snapshot.createTextNode(source.textContent || '') : null;
      }
      if (!(source instanceof Element) || OMITTED.has(source.tagName)) return null;
      if (source instanceof HTMLInputElement && source.type === 'hidden') return null;
      const computed = getComputedStyle(source);
      if (computed.display === 'none') return null;
      const target = snapshot.createElementNS(source.namespaceURI, source.localName);
      copyAttributes(source, target);
      const targetStyle = (target as HTMLElement | SVGElement).style;
      if (source.matches(EXCLUDED) || !required.has(source)) {
        // Empty placeholders retain layout, including the widget button's row in
        // an existing business dialog, without copying hidden content or resources.
        targetStyle.setProperty('visibility', 'hidden', 'important');
        targetStyle.setProperty('width', computed.width, 'important');
        targetStyle.setProperty('height', computed.height, 'important');
        return target;
      }
      const sensitive = isSensitive(source);
      if (sensitive && !(source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement || source instanceof HTMLSelectElement)) {
        targetStyle.setProperty('visibility', 'hidden', 'important');
        targetStyle.setProperty('width', computed.width, 'important');
        targetStyle.setProperty('height', computed.height, 'important');
      } else if (source instanceof HTMLCanvasElement) {
        if (source.width * source.height > MAX_PIXELS) throw new Error('页面画布过大，请手动上传截图。');
        try {(target as HTMLCanvasElement).getContext('2d')?.drawImage(source, 0, 0);} catch {throw new Error(CAPTURE_ERROR);}
        // Detect a tainted canvas before the renderer can silently omit it.
        try {source.toDataURL('image/png');} catch {throw new Error('当前画布无法安全读取，请手动上传截图。');}
      } else if (source instanceof HTMLImageElement || source instanceof SVGImageElement) {
        const original = source instanceof HTMLImageElement ? source.currentSrc || source.src : source.href.baseVal;
        const url = resourceUrl(original), local = url && resolved.get(url);
        if (local) target.setAttribute(source instanceof HTMLImageElement ? 'src' : 'href', local);
      } else if (source instanceof HTMLInputElement) {
        const input = target as HTMLInputElement;
        // File controls only accept an empty programmatic value. Their safety
        // labels can mention passwords/keys, so this must precede redaction.
        input.value = source.type === 'file' ? '' : sensitive ? '••••••' : source.value;
        input.checked = source.checked;
        // Native inputs keep one line even when their computed white-space is
        // normal. Give the local redraw the same rule in narrow form columns.
        input.style.setProperty('white-space', 'pre', 'important');
      } else if (source instanceof HTMLTextAreaElement) {
        (target as HTMLTextAreaElement).value = sensitive ? '••••••' : source.value;
      } else if (source instanceof HTMLSelectElement) {
        const select = target as HTMLSelectElement;
        for (const option of source.selectedOptions) {const copy = snapshot.createElement('option'); copy.text = sensitive ? '••••••' : option.text; copy.selected = true; select.appendChild(copy);}
      } else if (sensitive) {
        target.textContent = '已隐藏敏感内容';
      } else {
        for (const child of source.childNodes) {const copied = clone(child); if (copied) target.appendChild(copied);}
      }
      if (computed.animationName !== 'none') {
        // Freeze the current animated state rather than restarting a dialog's
        // fade/translation from its first (possibly invisible) frame.
        for (const property of computed) targetStyle.setProperty(property, safeCss(computed.getPropertyValue(property)));
        targetStyle.setProperty('animation', 'none', 'important');
      }
      // html2canvas-pro 2.4 parses transform matrices but not CSS's individual
      // translate property (used by the existing centered business dialogs).
      if (computed.translate && computed.translate !== 'none') {
        const parts = computed.translate.split(/\s+/), box = source.getBoundingClientRect();
        const offset = (part: string | undefined, size: number) => !part ? 0 : part.endsWith('%') ? parseFloat(part) * size / 100 : parseFloat(part);
        const x = offset(parts[0], box.width), y = offset(parts[1], box.height);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(CAPTURE_ERROR);
        targetStyle.setProperty('translate', 'none', 'important');
        targetStyle.setProperty('transform', `translate(${x}px, ${y}px) ${computed.transform === 'none' ? '' : computed.transform}`, 'important');
      }
      // The renderer clips box shadows incorrectly inside transformed dialogs.
      // Omit decorative shadows in the snapshot rather than covering real fields.
      targetStyle.setProperty('box-shadow', 'none', 'important');
      scrollers.push([source, target]);
      return target;
    };
    copyAttributes(document.documentElement, snapshot.documentElement);
    copyAttributes(document.body, snapshot.body);
    for (const child of document.body.childNodes) {const copied = clone(child); if (copied) snapshot.body.appendChild(copied);}
    snapshot.documentElement.style.minHeight = `${Math.max(document.documentElement.scrollHeight, viewport.y + viewport.height)}px`;
    snapshot.documentElement.style.minWidth = `${Math.max(document.documentElement.scrollWidth, viewport.x + viewport.width)}px`;
    for (const [source, target] of scrollers) {target.scrollLeft = source.scrollLeft; target.scrollTop = source.scrollTop;}
    frame.contentWindow.scrollTo(viewport.x, viewport.y);
    if (snapshot.fonts?.ready) await within(snapshot.fonts.ready, captureSignal, 3000);
    let renderingFailure = false;
    const scale = Math.min(2, devicePixelRatio || 1, MAX_EDGE / Math.max(viewport.width, viewport.height), Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)));
    canvas = await within(html2canvas(snapshot.documentElement, {
      x: viewport.x, y: viewport.y, width: viewport.width, height: viewport.height,
      scrollX: viewport.x, scrollY: viewport.y, windowWidth: viewport.width, windowHeight: viewport.height,
      scale, logging: false, enablePerformanceMonitoring: false, allowTaint: false,
      useCORS: false, proxy: undefined, foreignObjectRendering: false, removeContainer: true,
      imageTimeout: 5000, signal: captureSignal,
      customIsSameOrigin: value => {if (!value.startsWith('data:')) throw new Error(CAPTURE_ERROR); return true;},
      onError: () => {renderingFailure = true;},
      onclone: cloned => {cloned.querySelectorAll('input[type=password]').forEach(input => {(input as HTMLInputElement).value = '••••••';});},
    }), captureSignal, 12000);
    if (resourceFailure || renderingFailure || !canvas.width || !canvas.height || canvas.width * canvas.height > MAX_PIXELS || Math.max(canvas.width, canvas.height) > MAX_EDGE) throw new Error(CAPTURE_ERROR);
    let blob = await toPng(canvas, captureSignal);
    for (let attempt = 0; blob.size > MAX_BYTES && attempt < 3; attempt++) {
      const smaller = document.createElement('canvas');
      smaller.width = Math.max(1, Math.floor(canvas.width * .75)); smaller.height = Math.max(1, Math.floor(canvas.height * .75));
      const context = smaller.getContext('2d');
      if (!context) throw new Error(CAPTURE_ERROR);
      context.drawImage(canvas, 0, 0, smaller.width, smaller.height);
      canvas.width = 0; canvas.height = 0; canvas = smaller;
      blob = await toPng(canvas, captureSignal);
    }
    checkAbort(captureSignal);
    if (!blob.size || blob.size > MAX_BYTES) throw new Error('截图过大，请手动裁剪后上传。');
    return new File([blob], `feedback-page-${Date.now()}.png`, {type: 'image/png'});
  } catch (error) {
    if (signal?.aborted) throw new DOMException('已取消截图', 'AbortError');
    if (captureSignal.aborted) throw new Error('截图已超时，请重试或手动上传截图。');
    if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) throw error;
    throw new Error(CAPTURE_ERROR);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
    controller.abort();
    frame?.remove();
    if (canvas) {canvas.width = 0; canvas.height = 0;}
  }
}
