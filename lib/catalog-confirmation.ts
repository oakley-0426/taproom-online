import {adoptionChoices} from './catalog-adoption';
import type {CatalogRow} from './catalog';

// Country evidence remains in the review; the master uses canonical slot classifications.
const countryOrigins:Record<string,string>={美国:'美洲',加拿大:'美洲',墨西哥:'美洲',德国:'欧洲',英国:'欧洲',比利时:'欧洲',法国:'欧洲',荷兰:'欧洲',丹麦:'欧洲',瑞典:'欧洲',挪威:'欧洲',芬兰:'欧洲',意大利:'欧洲',西班牙:'欧洲',波兰:'欧洲',捷克:'欧洲',澳大利亚:'其他',新西兰:'其他',韩国:'其他'};
export function textConfirmationChoice(row:CatalogRow,key:string,master=false){
 const choice=adoptionChoices({...row,beerId:undefined}).find(c=>c.key===key&&!c.image);
 if(!choice)return undefined;
 if(master&&choice.field===4&&!['中国','日本','欧洲','美洲','其他','未知'].includes(choice.value)){
  const origin=countryOrigins[choice.value];
  if(!origin)return {...choice,sourceValue:choice.value,blocked:'原产地尚不能对应基础分类，请先选择产地分类',manualReview:false};
  return {...choice,value:origin,sourceValue:choice.value};
 }
 return {...choice,sourceValue:choice.value};
}
