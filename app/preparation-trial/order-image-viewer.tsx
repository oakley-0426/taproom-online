'use client';

import {useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent} from 'react';
import {Maximize2, RotateCcw, ZoomIn, ZoomOut} from 'lucide-react';
import './order-image-viewer.css';

type Size = {width: number; height: number};
type Point = {x: number; y: number};
type View = Point & {scale: number};
type ImageStatus = 'loading' | 'ready' | 'error';

const INITIAL_VIEW: View = {scale: 1, x: 0, y: 0};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function fitScale(frame: Size, image: Size) {
  return Math.min(1, Math.max(1, frame.width - 32) / image.width, Math.max(1, frame.height - 32) / image.height);
}

function constrainView(view: View, frame: Size, image: Size): View {
  if (!frame.width || !image.width) return view;
  const scale = clamp(view.scale, Math.min(0.1, fitScale(frame, image) / 2), 8);
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    scale,
    x: clamp(view.x, Math.min(0, frame.width - width), Math.max(0, frame.width - width)),
    y: clamp(view.y, Math.min(0, frame.height - height), Math.max(0, frame.height - height)),
  };
}

/** A private or local image URL is rendered directly; image bytes never leave this page. */
export function OrderImageViewer({src, label = '原始订单图片'}: {src: string; label?: string}) {
  // A new source gets a new canvas, including load/error, pointer and zoom state.
  return <OrderImageCanvas key={src} src={src} label={label}/>;
}

function OrderImageCanvas({src, label}: {src: string; label: string}) {
  const instructionsId = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageSize = useRef<Size>({width: 0, height: 0});
  const frameSize = useRef<Size>({width: 0, height: 0});
  const currentView = useRef<View>(INITIAL_VIEW);
  const fitMode = useRef(true);
  const points = useRef(new Map<number, Point>());
  const ready = useRef(false);
  const [view, setView] = useState<View>(INITIAL_VIEW);
  const [status, setStatus] = useState<ImageStatus>('loading');
  const [dragging, setDragging] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const applyView = useCallback((next: View) => {
    const constrained = constrainView(next, frameSize.current, imageSize.current);
    currentView.current = constrained;
    setView(constrained);
    return constrained;
  }, []);

  const fit = useCallback(() => {
    if (!ready.current) return;
    fitMode.current = true;
    const scale = fitScale(frameSize.current, imageSize.current);
    applyView({scale, x: (frameSize.current.width - imageSize.current.width * scale) / 2, y: (frameSize.current.height - imageSize.current.height * scale) / 2});
  }, [applyView]);

  const zoomAt = useCallback((factor: number, anchor: Point) => {
    if (!ready.current) return;
    const previous = currentView.current;
    const scale = clamp(previous.scale * factor, Math.min(0.1, fitScale(frameSize.current, imageSize.current) / 2), 8);
    fitMode.current = false;
    applyView({
      scale,
      x: anchor.x - (anchor.x - previous.x) * scale / previous.scale,
      y: anchor.y - (anchor.y - previous.y) * scale / previous.scale,
    });
  }, [applyView]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const resize = () => {
      const previous = frameSize.current;
      frameSize.current = {width: viewport.clientWidth, height: viewport.clientHeight};
      if (fitMode.current) fit();
      else applyView({
        ...currentView.current,
        x: currentView.current.x + (frameSize.current.width - previous.width) / 2,
        y: currentView.current.y + (frameSize.current.height - previous.height) / 2,
      });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [applyView, fit]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    // The non-passive listener is limited to this canvas. Page gestures elsewhere stay native.
    const onWheel = (event: WheelEvent) => {
      if (!ready.current) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frameSize.current.height : 1;
      let deltaX = event.deltaX * unit;
      let deltaY = event.deltaY * unit;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = viewport.getBoundingClientRect();
        zoomAt(Math.exp(-clamp(deltaY, -240, 240) * 0.005), {x: event.clientX - rect.left, y: event.clientY - rect.top});
        return;
      }
      if (event.shiftKey && !deltaX) { deltaX = deltaY; deltaY = 0; }
      const previous = currentView.current;
      if (imageSize.current.width * previous.scale <= frameSize.current.width) deltaX = 0;
      if (imageSize.current.height * previous.scale <= frameSize.current.height) deltaY = 0;
      const next = constrainView({...previous, x: previous.x - deltaX, y: previous.y - deltaY}, frameSize.current, imageSize.current);
      // Once the image reaches an edge, normal scrolling can continue down the page.
      if (Math.abs(next.x - previous.x) > 0.01 || Math.abs(next.y - previous.y) > 0.01) {
        event.preventDefault();
        fitMode.current = false;
        applyView(next);
      }
    };
    viewport.addEventListener('wheel', onWheel, {passive: false});
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [applyView, zoomAt]);

  function pointerPosition(event: ReactPointerEvent<HTMLDivElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return {x: event.clientX - rect.left, y: event.clientY - rect.top};
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!ready.current || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.currentTarget.focus({preventScroll: true});
    points.current.set(event.pointerId, pointerPosition(event));
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function pointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!points.current.has(event.pointerId)) return;
    const previousPoints = [...points.current.values()];
    const previousPoint = points.current.get(event.pointerId)!;
    const point = pointerPosition(event);
    points.current.set(event.pointerId, point);
    const previous = currentView.current;
    fitMode.current = false;
    if (points.current.size >= 2) {
      const nextPoints = [...points.current.values()];
      const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
      const beforeDistance = distance(previousPoints[0], previousPoints[1]);
      if (beforeDistance < 1) return;
      const beforeCenter = {x: (previousPoints[0].x + previousPoints[1].x) / 2, y: (previousPoints[0].y + previousPoints[1].y) / 2};
      const nextCenter = {x: (nextPoints[0].x + nextPoints[1].x) / 2, y: (nextPoints[0].y + nextPoints[1].y) / 2};
      const scale = clamp(previous.scale * distance(nextPoints[0], nextPoints[1]) / beforeDistance, Math.min(0.1, fitScale(frameSize.current, imageSize.current) / 2), 8);
      applyView({
        scale,
        x: nextCenter.x - (beforeCenter.x - previous.x) * scale / previous.scale,
        y: nextCenter.y - (beforeCenter.y - previous.y) * scale / previous.scale,
      });
    } else applyView({...previous, x: previous.x + point.x - previousPoint.x, y: previous.y + point.y - previousPoint.y});
  }

  function releasePointer(event: ReactPointerEvent<HTMLDivElement>) {
    points.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(points.current.size > 0);
  }

  function zoomFromButton(factor: number) {
    zoomAt(factor, {x: frameSize.current.width / 2, y: frameSize.current.height / 2});
  }

  const disabled = status !== 'ready';
  return <section className="prep-image-viewer" aria-label={`${label}查看器`}>
    <div className="prep-image-toolbar">
      <div className="prep-image-toolbar-label"><span>{label}</span><output aria-label="图片缩放比例" aria-live="polite">{Math.round(view.scale * 100)}%</output></div>
      <div className="prep-image-actions" role="group" aria-label="图片查看工具">
        <button type="button" disabled={disabled} aria-label="缩小订单图片" onClick={() => zoomFromButton(1 / 1.25)}><ZoomOut size={16}/><span>缩小</span></button>
        <button type="button" disabled={disabled} aria-label="放大订单图片" onClick={() => zoomFromButton(1.25)}><ZoomIn size={16}/><span>放大</span></button>
        <button type="button" disabled={disabled} aria-label="订单图片适合窗口" title="订单图片适合窗口" onClick={fit}><Maximize2 size={15}/><span>适合窗口</span></button>
        <button type="button" disabled={disabled} aria-label="重置为原始尺寸" title="恢复原始尺寸并居中" onClick={() => {
          fitMode.current = false;
          applyView({scale: 1, x: (frameSize.current.width - imageSize.current.width) / 2, y: (frameSize.current.height - imageSize.current.height) / 2});
        }}><RotateCcw size={15}/><span>重置</span></button>
      </div>
    </div>
    <div
      ref={viewportRef}
      className={`prep-image-canvas${dragging ? ' prep-image-dragging' : ''}`}
      role="region"
      aria-label={label}
      aria-roledescription="可缩放图片查看器"
      aria-describedby={instructionsId}
      aria-busy={status === 'loading'}
      tabIndex={0}
      data-scale={view.scale}
      data-offset-x={view.x}
      data-offset-y={view.y}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={releasePointer}
      onPointerCancel={releasePointer}
      onLostPointerCapture={releasePointer}
      onKeyDown={event => {
        if (disabled) return;
        if (event.key === '+' || event.key === '=') {event.preventDefault(); zoomFromButton(1.25);}
        else if (event.key === '-') {event.preventDefault(); zoomFromButton(1 / 1.25);}
        else if (event.key === '0' || event.key === 'Home') {event.preventDefault(); fit();}
        else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
          event.preventDefault();
          fitMode.current = false;
          const step = event.shiftKey ? 120 : 40;
          const dx = event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0;
          const dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
          applyView({...currentView.current, x: currentView.current.x + dx, y: currentView.current.y + dy});
        }
      }}
    >
      {status === 'loading' && <div className="prep-image-message" role="status"><span className="prep-image-loading"/>正在加载订单图片…</div>}
      {status === 'error' && <div className="prep-image-message" role="alert"><strong>订单图片暂时无法显示</strong><span>请检查网络或登录状态，再重新加载。</span><button type="button" onClick={() => {setStatus('loading'); setAttempt(value => value + 1);}}>重新加载</button></div>}
      <img
        key={attempt}
        src={src}
        alt={label}
        draggable={false}
        className="prep-image-content"
        style={{visibility: status === 'ready' ? 'visible' : 'hidden', width: imageSize.current.width || undefined, height: imageSize.current.height || undefined, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`}}
        onLoad={event => {
          imageSize.current = {width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight};
          const viewport = viewportRef.current;
          if (viewport) frameSize.current = {width: viewport.clientWidth, height: viewport.clientHeight};
          ready.current = true;
          setStatus('ready');
          fit();
        }}
        onError={() => {ready.current = false; setStatus('error');}}
      />
    </div>
    <p className="prep-image-help" id={instructionsId}>拖拽查看细节 · 触控板双指捏合缩放，双指滚动平移 · 手机双指缩放、单指拖动 · 键盘 + / − 缩放，方向键平移，0 适合窗口</p>
  </section>;
}

export default OrderImageViewer;
