'use strict';

// Independent static hosting: set the public URLs of the existing business app.
// The public test site and its staff login share one HTTPS host.
// Other installations configure their own approved login URLs.
window.NAUGHTY_MONKEY_SITE = Object.freeze({
  mainLoginUrl: window.location?.origin === 'https://test.naughtymonkey.cn' ? '/tap-control' : '',
  supplierLoginUrl: '',
  registration: Object.freeze({company:'北京顽啤猴餐饮管理有限公司',icp:'京ICP备2024047553号-2',icpUrl:'https://beian.miit.gov.cn/',publicSecurityNumber:'',publicSecurityUrl:''}),
  channels: Object.freeze([
    Object.freeze({id:'wechat',name:'顽啤猴',label:'微信公众号',icon:'wechat',qr:'assets/wechat-official-account-qr.jpg',url:''}),
    Object.freeze({id:'miniapp',name:'顽啤猴精酿',label:'微信小程序',icon:'miniapp',qr:'',url:'',shareCode:'#小程序://顽啤猴精酿/AYWKvxdk5xvIVSc'}),
    Object.freeze({id:'weibo',name:'顽啤猴',label:'微博',icon:'weibo',qr:'assets/weibo-qr.png',url:'https://weibo.com/u/1949977725'})
  ]),
  location: Object.freeze({name:'顽啤猴精酿',address:'北京市朝阳区青年路华纺易城5号楼1号底商',city:'北京',coordinates:null})
});
