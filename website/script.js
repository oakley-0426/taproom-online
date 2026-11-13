'use strict';

const menuToggle = document.querySelector('.menu-toggle');
const nav = document.querySelector('#main-nav');
function closeMenu() {
  menuToggle.setAttribute('aria-expanded', 'false');
  nav.classList.remove('is-open');
}
menuToggle.addEventListener('click', () => {
  const expanded = menuToggle.getAttribute('aria-expanded') !== 'true';
  menuToggle.setAttribute('aria-expanded', String(expanded));
  nav.classList.toggle('is-open', expanded);
});
nav.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMenu));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menuToggle.focus();
  }
});
document.addEventListener('click', event => {
  if (!event.target.closest('.site-header')) closeMenu();
});
window.matchMedia('(min-width: 1081px)').addEventListener('change', closeMenu);

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
if (!reducedMotion.matches && 'IntersectionObserver' in window) {
  document.documentElement.classList.add('js-motion');
  const revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.06 });
  document.querySelectorAll('.reveal').forEach(element => revealObserver.observe(element));
}
reducedMotion.addEventListener('change', event => {
  if (event.matches) document.documentElement.classList.remove('js-motion');
});

// Pick the last section whose heading has reached the sticky header. This stays
// deterministic when two sections intersect or when the page is opened at an anchor.
const chapterLinks = [...nav.querySelectorAll('a[href^="#"]')];
const chapters = chapterLinks.map(link => document.querySelector(link.hash)).filter(Boolean);
let chapterFrame = 0;
function updateChapter() {
  chapterFrame = 0;
  const headerBottom = document.querySelector('.site-header').getBoundingClientRect().bottom;
  const marker = headerBottom + 24;
  let current = null;
  for (const section of chapters) {
    if (section.getBoundingClientRect().top <= marker) current = section;
  }
  if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4) current = chapters.at(-1);
  chapterLinks.forEach(link => {
    if (current && link.hash === `#${current.id}`) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}
function queueChapter() {
  if (!chapterFrame) chapterFrame = requestAnimationFrame(updateChapter);
}
window.addEventListener('scroll', queueChapter, { passive: true });
window.addEventListener('resize', queueChapter);
window.addEventListener('load', queueChapter);
window.addEventListener('hashchange', queueChapter);
window.addEventListener('popstate', queueChapter);
function measureHeader(){document.documentElement.style.setProperty('--measured-header-height', `${Math.ceil(document.querySelector('.site-header').getBoundingClientRect().height)}px`);queueChapter();}
new ResizeObserver(measureHeader).observe(document.querySelector('.site-header'));
measureHeader();
updateChapter();

const loginHelp = document.querySelector('.login-help');
const loginMessage = document.querySelector('#login-help-message');
let loginTrigger;
function showLoginHelp(trigger, message) {
  closeMenu();
  loginTrigger = trigger;
  loginMessage.textContent = message;
  loginHelp.showModal();
}
function loginAddress(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  if (!/^https?:\/\//i.test(raw) && !/^\/(?!\/)/.test(raw)) return null;
  try {
    const address = new URL(raw, window.location.href);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) return null;
    const here = new URL(window.location.href);
    // Avoid sending visitors back to this same static homepage by mistake.
    const pagePath = pathname => pathname.replace(/\/index\.html$/, '/');
    if (address.origin === here.origin && pagePath(address.pathname) === pagePath(here.pathname)) return null;
    return address.href;
  } catch { return null; }
}
const siteConfig = window.NAUGHTY_MONKEY_SITE || {};
document.querySelectorAll('[data-login]').forEach(link => {
  const label = link.dataset.login === 'main' ? '门店登录' : '供应商登录';
  const configured = siteConfig[link.dataset.login === 'main' ? 'mainLoginUrl' : 'supplierLoginUrl'];
  const address = loginAddress(configured);
  if (address) {
    link.href = address;
    link.title = `前往${label}，新窗口打开`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', `${label}，新窗口打开`);
  } else {
    link.title = `${label}入口暂不可用，查看帮助`;
    link.addEventListener('click', event => {
      event.preventDefault();
      showLoginHelp(link, `${label}入口暂未配置或地址无效，请联系门店管理员获取登录地址。`);
    });
  }
});
document.querySelector('.login-help-link').addEventListener('click', event => {
  event.preventDefault();
  showLoginHelp(event.currentTarget, '请使用顶部的登录入口。门店员工选择“登录”，供货方选择“供应商登录”。');
});
loginHelp.querySelector('button').addEventListener('click', () => loginHelp.close());
loginHelp.addEventListener('click', event => { if (event.target === loginHelp) loginHelp.close(); });
loginHelp.addEventListener('close', () => loginTrigger?.focus({ preventScroll: true }));

const photoButtons = [...document.querySelectorAll('[data-photo]')];
const photos = photoButtons.map(button => ({
  source: button.querySelector('img').getAttribute('src'),
  alt: button.querySelector('img').alt
}));
const dialog = document.querySelector('.lightbox');
const dialogImage = dialog.querySelector('img');
const dialogCaption = dialog.querySelector('figcaption');
const dialogCounter = dialog.querySelector('.lightbox-counter');
let photoIndex = 0;
let triggerButton;
function showPhoto(index) {
  photoIndex = (index + photos.length) % photos.length;
  dialogImage.src = photos[photoIndex].source;
  dialogImage.alt = photos[photoIndex].alt;
  dialogCaption.textContent = photos[photoIndex].alt;
  dialogCounter.textContent = `${String(photoIndex + 1).padStart(2, '0')} / ${String(photos.length).padStart(2, '0')}`;
}
photoButtons.forEach((button, index) => button.addEventListener('click', () => {
  triggerButton = button;
  showPhoto(index);
  dialog.showModal();
  document.body.classList.add('dialog-open');
}));
dialog.querySelector('.lightbox-close').addEventListener('click', () => dialog.close());
dialog.querySelector('.lightbox-prev').addEventListener('click', () => showPhoto(photoIndex - 1));
dialog.querySelector('.lightbox-next').addEventListener('click', () => showPhoto(photoIndex + 1));
dialog.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft') { event.preventDefault(); showPhoto(photoIndex - 1); }
  if (event.key === 'ArrowRight') { event.preventDefault(); showPhoto(photoIndex + 1); }
});
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => {
  document.body.classList.remove('dialog-open');
  triggerButton?.focus({ preventScroll: true });
});

// One public address; no visitor geolocation and no guessed map coordinates.
const locationInfo = siteConfig.location;
const locationDialog = document.querySelector('.location-dialog');
const locationTrigger = document.querySelector('.location-link');
const locationAddress = document.querySelector('#location-address');
const locationStatus = document.querySelector('.location-status');
if (locationInfo?.name && locationInfo?.address) {
  document.querySelectorAll('[data-location-name]').forEach(node => { node.textContent = locationInfo.name; });
  document.querySelectorAll('[data-location-address]').forEach(node => { node.textContent = locationInfo.address; });
  locationAddress.value = locationInfo.address;
  const query = `${locationInfo.name} ${locationInfo.address}`;
  const url = (base, params) => { const result = new URL(base); Object.entries(params).forEach(([key,value]) => result.searchParams.set(key,value)); return result.href; };
  const maps = [
    {name:'高德地图',href:url('https://uri.amap.com/search',{keyword:query,city:locationInfo.city,src:'naughtymonkey',callnative:'1'})},
    {name:'腾讯地图',href:'https://map.qq.com/',manual:true},
    {name:'百度地图',href:url('https://api.map.baidu.com/place/search',{query,region:locationInfo.city,output:'html',src:'webapp.naughtymonkey'})},
    {name:'Apple 地图',href:url('https://maps.apple.com/search',{query})},
    {name:'Google Maps',href:url('https://www.google.com/maps/search/',{api:'1',query})}
  ];
  maps.forEach(map => {
    const link = document.createElement('a'); link.href = map.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = map.name; link.setAttribute('aria-label', `${map.name}，${map.manual?'复制地址后搜索，':''}新窗口打开`);
    const hint = document.createElement('small'); hint.textContent = map.manual?'复制地址后搜索':'搜索门店 ↗'; link.append(hint);
    link.addEventListener('click', () => { locationStatus.textContent = map.manual?'请先复制上方门店地址，在腾讯地图中粘贴搜索。':'已请求打开地图。若新窗口未出现，可复制地址后手动搜索。'; });
    document.querySelector('.location-maps').append(link);
  });
}
locationTrigger.addEventListener('click', () => { closeMenu(); locationStatus.textContent = ''; locationDialog.showModal(); });
locationDialog.querySelector('.location-close').addEventListener('click', () => locationDialog.close());
locationDialog.addEventListener('click', event => { if (event.target === locationDialog) { const box=locationDialog.getBoundingClientRect(); if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom) locationDialog.close(); } });
locationDialog.addEventListener('close', () => locationTrigger.focus({preventScroll:true}));
document.querySelector('.location-copy').addEventListener('click', async () => {
  try { if(!navigator.clipboard?.writeText)throw Error('clipboard unavailable'); await navigator.clipboard.writeText(`${locationInfo.name} · ${locationAddress.value}`); locationStatus.textContent='地址已复制，打开地图后可粘贴搜索。'; }
  catch { locationAddress.focus(); locationAddress.select(); locationStatus.textContent='暂时无法自动复制。地址已选中，请长按复制，或按 Ctrl/Cmd+C。'; }
});


// Public registration and channels only. Missing material stays out of visitor UI.
function publicWebAddress(value) {
  try { const address=new URL(value); return address.protocol==='https:'&&!address.username&&!address.password ? address.href : null; } catch { return null; }
}
const registration=siteConfig.registration;
document.querySelector('[data-copyright-year]').textContent=String(new Date().getFullYear());
if(registration?.company)document.querySelector('[data-company]').textContent=registration.company;
if(registration?.icp&&publicWebAddress(registration.icpUrl)){
  const link=document.querySelector('[data-icp]');link.textContent=registration.icp;link.href=publicWebAddress(registration.icpUrl);
}
if(registration?.publicSecurityNumber&&publicWebAddress(registration.publicSecurityUrl)){
  const link=document.querySelector('[data-public-security]');link.textContent=registration.publicSecurityNumber;link.href=publicWebAddress(registration.publicSecurityUrl);link.hidden=false;
}
const channelIcons={
  wechat:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3C4.6 3 1 5.8 1 9.2c0 1.9 1 3.6 2.7 4.8L3 17l3.2-1.5c.9.2 1.8.3 2.8.3.3-4 3.7-6.9 8.3-6.9C17 5.6 13.4 3 9 3Z"/><path d="M23 14.3c0-2.8-2.9-5.1-6.4-5.1s-6.4 2.3-6.4 5.1 2.9 5.1 6.4 5.1c.8 0 1.5-.1 2.2-.3l2.6 1.2-.6-2.4c1.4-.9 2.2-2.2 2.2-3.6Z"/></svg>',
  weibo:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 10c2 1.2 3 2.8 2.5 4.7C20.7 18.2 15.6 21 10 21c-5 0-9-2.4-9-5.5 0-2 1.4-4.4 4-6.9C8.5 5.3 12.5 4 13.8 5.4c.7.8.3 2.2-.2 3.5 3.1-.7 5.2-.2 5.4 1.1ZM6 15c0 1.8 2.3 3.1 5.1 2.8 2.9-.3 5-1.9 4.8-3.8-.2-1.8-2.6-2.9-5.5-2.6C7.7 11.7 5.8 13.2 6 15Z"/><path fill="none" stroke="currentColor" stroke-width="2" d="M17 2a7 7 0 0 1 6 6M17 5a4 4 0 0 1 3 3"/></svg>',
  miniapp:'<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.5" d="M8 16V8a4 4 0 1 1 4 4H8a4 4 0 1 0 4 4V8"/></svg>'
};
const channelDialog=document.querySelector('.channel-dialog'),channelContent=channelDialog.querySelector('.channel-dialog-content');
let channelTrigger=null;
const desktopChannels=()=>window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 701px)').matches;
function channelImage(value){return typeof value==='string'&&/^assets\/[a-z0-9._-]+$/i.test(value)?value:null;}
function channelCard(channel,withLink){
  const card=document.createElement('div');card.className='channel-card';
  const name=document.createElement('p');name.textContent=channel.name;card.append(name);
  const qr=channelImage(channel.qr),address=publicWebAddress(channel.url);
  if(qr){
    const image=document.createElement('img');image.src=qr;image.alt=channel.label+'「'+channel.name+'」二维码';image.width=240;image.height=240;card.append(image);
    const failure=document.createElement('div');failure.className='channel-image-failure';failure.hidden=true;
    const message=document.createElement('p');message.textContent=channel.label+'二维码暂时无法加载。';
    const retry=document.createElement('button');retry.type='button';retry.textContent='重新加载二维码';retry.addEventListener('click',()=>{failure.hidden=true;image.hidden=false;image.src=qr;});failure.append(message,retry);card.append(failure);
    image.addEventListener('error',()=>{image.hidden=true;failure.hidden=false;});
    const hint=document.createElement('small');hint.textContent='使用微信或对应应用扫描二维码';card.append(hint);
  }
  if(withLink&&address){const link=document.createElement('a');link.href=address;link.target='_blank';link.rel='noopener noreferrer';link.className='button channel-open';link.textContent='前往'+channel.label+' ↗';card.append(link);}
  return card;
}
function showChannel(channel,trigger){
  channelTrigger=trigger;document.querySelectorAll('.channel-preview').forEach(preview=>{preview.hidden=true;});
  channelDialog.querySelector('h2').textContent=channel.label;channelContent.replaceChildren(channelCard(channel,true));channelDialog.showModal();document.body.classList.add('dialog-open');
}
for(const channel of Array.isArray(siteConfig.channels)?siteConfig.channels:[]){
  if(!['wechat','miniapp','weibo'].includes(channel.id)||!channel.name||!channel.label)continue;
  const qr=channelImage(channel.qr),address=publicWebAddress(channel.url);if(!qr&&!address)continue;
  const item=document.createElement('div');item.className='official-channel';item.dataset.channel=channel.id;
  const trigger=document.createElement(address?'a':'button');trigger.className='channel-trigger';if(!address)trigger.type='button';
  trigger.innerHTML=channelIcons[channel.icon]||channelIcons.miniapp;const label=document.createElement('span');label.textContent=channel.label;trigger.append(label);
  if(address){trigger.href=address;trigger.target='_blank';trigger.rel='noopener noreferrer';}
  trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-label',channel.label+'「'+channel.name+'」');
  item.append(trigger);
  if(qr){
    const preview=document.createElement('div');preview.className='channel-preview';preview.hidden=true;preview.setAttribute('role','region');preview.setAttribute('aria-label',channel.label+'二维码预览');preview.append(channelCard(channel,false));item.append(preview);
    let hideTimer;
    const show=()=>{if(!desktopChannels())return;clearTimeout(hideTimer);document.querySelectorAll('.channel-preview').forEach(other=>{if(other!==preview)other.hidden=true;});preview.hidden=false;};
    const hide=()=>{clearTimeout(hideTimer);hideTimer=setTimeout(()=>{preview.hidden=true;},180);};
    item.addEventListener('mouseenter',show);item.addEventListener('mouseleave',hide);item.addEventListener('focusin',show);
    item.addEventListener('focusout',event=>{if(!item.contains(event.relatedTarget))hide();});
    item.addEventListener('keydown',event=>{if(event.key==='Escape'){trigger.focus({preventScroll:true});preview.hidden=true;}});
  }
  trigger.addEventListener('click',event=>{if(!desktopChannels()||!address){event.preventDefault();showChannel(channel,trigger);}});
  document.querySelector('.official-channels').append(item);
}
channelDialog.querySelector('.channel-dialog-close').addEventListener('click',()=>channelDialog.close());
channelDialog.addEventListener('click',event=>{if(event.target===channelDialog){const box=channelDialog.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)channelDialog.close();}});
channelDialog.addEventListener('close',()=>{document.body.classList.remove('dialog-open');channelContent.replaceChildren();channelTrigger?.focus({preventScroll:true});});
