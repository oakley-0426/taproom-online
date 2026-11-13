/** Shared validation for completed beer information. Drafts may remain incomplete. */
export function beerAbvIssue(value:unknown,{required=false}:{required?:boolean}={}):string{
 if(value===undefined||value===null||typeof value==='string'&&!value.trim())return required?'请填写酒精度（0—100%，可填写0）':'';
 if(!['string','number'].includes(typeof value)||typeof value==='string'&&value.length>80||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>100)return '酒精度应为0—100的有效数值';
 return '';
}
export function optionalBeerEnglishName(value:unknown,previous=''):string{
 if(value===undefined)return previous;
 if(typeof value!=='string'||value.length>500||/[\r\n\u0000]/.test(value))throw Error('英文名称应为不超过500字的单行文字');
 return value.trim();
}

/** IBU is optional. Preserve zero and high reported bitterness without guessing a cap. */
export function beerIbuIssue(value:unknown):string{
 if(value===undefined||value===null||typeof value==='string'&&!value.trim())return '';
 const text=String(value).trim();
 if(!['string','number'].includes(typeof value)||text.length>80||!/^\d+(?:\.\d+)?$/.test(text)||!Number.isFinite(Number(text)))return '苦度 IBU 应为非负数，未知时可留空';
 return '';
}
export function optionalBeerIbu(value:unknown,previous=''):string{
 if(value===undefined)return previous;
 const issue=beerIbuIssue(value);if(issue)throw Error(issue);
 return value===null?'':String(value).trim();
}
