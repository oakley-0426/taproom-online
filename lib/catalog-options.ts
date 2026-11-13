export const catalogDropdownFields=[9,10,14,16,18,19,20] as const;
export const catalogLabelFields=[14,16,18,19,20] as const;
export type CatalogOptions=Partial<Record<number,string[]>>;
export function optionName(value:unknown){if(typeof value!=='string'||!value.trim()||value.length>100||/[\r\n\u0000]/.test(value))throw Error('选项名称须为1—100字');return value.trim();}
export function referenceLabels(value:unknown):Record<string,string>{
 if(value===undefined)return {};
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('资料标签格式错误');
 const result:Record<string,string>={};for(const [field,name] of Object.entries(value)){if(!['19','20'].includes(field)||typeof name!=='string'||name.length>100)throw Error('资料标签格式错误');result[field]=name.trim();}return result;
}
