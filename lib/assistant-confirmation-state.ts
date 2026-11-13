/** Local feedback only. The server still independently checks every signed action. */
export function physicalConnectionIssues(expected:string,scannedCode:string,connectionConfirmed:boolean,number?:number,automaticTap=false):string[] {
  const prefix=number===undefined?'':`第 ${number} 项：`;
  return [
    ...(scannedCode&&scannedCode!==expected?[`${prefix}辅助核对的桶号与 ${expected} 不一致。`]:[]),
    ...(!connectionConfirmed?[prefix+(automaticTap?'尚未核对酒桶和酒板安排。':'尚未确认实际接桶及必要的管路处理。')]:[]),
  ];
}

export function assistantConfirmationBlockers(input:{busy?:string|null;requiresPreview:boolean;expiresAt:number;now?:number;conflictingUnknown:boolean;hasPendingText:boolean;connectionIssues:string[];paymentRequired:boolean;paymentConfirmed:boolean;receiptInvalid:boolean}):string[] {
  return [
    ...(input.busy?[input.busy==='execute'?'正在提交本次确认，请等待回执，勿重复操作。':input.busy==='recognize'?'正在核对最新内容并生成预览，请稍候。':'正在读取或识别，请等待当前操作结束。']:[]),
    ...(input.requiresPreview||input.hasPendingText?['内容已修改，需重新预览后才能确认。']:[]),
    ...(input.expiresAt<=(input.now??Date.now())?['本次预览已过期，请重新预览。']:[]),
    ...(input.conflictingUnknown?['同一对象仍有待核实回执，请先核对原执行结果。']:[]),
    ...input.connectionIssues,
    ...(input.paymentRequired&&!input.paymentConfirmed?['尚未勾选本单实际支付事实。']:[]),
    ...(input.receiptInvalid?['本次实际收货数量或规格尚未取得有效预览。']:[]),
  ];
}
