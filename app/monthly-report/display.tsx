import {useState, type ReactNode} from 'react';

export const numeric=(value:number|null|undefined, digits=1)=>value==null?'待核对':value.toLocaleString('zh-CN',{maximumFractionDigits:digits});
export const hours=(value:number|null|undefined)=>value==null?'待核对':numeric(value)+' 小时';
export const money=(cents:number|null|undefined)=>cents==null?'未知':(cents/100).toLocaleString('zh-CN',{style:'currency',currency:'CNY'});
export const percent=(part:number)=>numeric(part*100)+'%';
export const timestamp=(value:string|number)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});

export function Metric({label,value,note}:{label:string;value:ReactNode;note?:ReactNode}){
  return <div className="mr-metric"><dt>{label}</dt><dd>{value}</dd>{note&&<small>{note}</small>}</div>;
}

export function Table({title,columns,rows}:{title:string;columns:string[];rows:ReactNode[][]}){
  const [limit,setLimit]=useState(30);
  if(!rows.length)return <p className="mr-empty">本期没有{title}记录。</p>;
  return <><div className="mr-table-wrap" tabIndex={0} aria-label={title+'，可横向滚动'}><table aria-label={title}><thead><tr>{columns.map(c=><th scope="col" key={c}>{c}</th>)}</tr></thead><tbody>{rows.slice(0,limit).map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>{limit<rows.length&&<button className="mr-more" onClick={()=>setLimit(n=>n+30)}>再显示 {Math.min(30,rows.length-limit)} 行（共 {rows.length} 行）</button>}</>;
}

export function Notes({notes}:{notes:readonly string[]}){
  return notes.length>0?<aside className="mr-notes"><h3>数据口径与待核对项</h3><ul>{Array.from(new Set(notes)).map(note=><li key={note}>{note}</li>)}</ul></aside>:null;
}
