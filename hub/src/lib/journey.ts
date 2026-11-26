import type {Merchant,Settings,Device,TriggerType,HistoricalSentiment} from '../types/domain';
import {outboundCadence,sentimentFor} from './care';
export const journeyStages=[['PURCHASE','1 · Mua loa'],['ACTIVATE','2 · Kích hoạt & giao dịch đầu'],['PERIODIC','3 · Đồng hành định kỳ'],['ANOMALY','4 · Tín hiệu bất thường'],['INCIDENT','5 · Sự cố hệ thống'],['FOLLOWUP','6 · Hỏi thăm sau sự cố']] as const;
export function journeyTriggers(m:Merchant,devices:Device[],settings:Settings,at:Date){const days=(v?:string)=>v?(at.getTime()-new Date(v).getTime())/86400000:0,result:{trigger:TriggerType;reason:string}[]=[];
 if(m.milestones.deliveredAt&&days(m.milestones.deliveredAt)>=0&&days(m.milestones.deliveredAt)<2)result.push({trigger:'ORDER_DELIVERED',reason:'Đơn giao thành công · Chào mừng và giới thiệu nơi hỗ trợ'});
 if(m.stage==='UNMAPPED'&&days(m.milestones.deliveredAt)>=settings.triggerThresholds.unmappedDays)result.push({trigger:'DELIVERED_UNMAPPED',reason:`Chưa map sau ${settings.triggerThresholds.unmappedDays} ngày`});
 if(m.stage==='MAPPED_NO_TXN'&&days(m.milestones.mappedAt)>=settings.triggerThresholds.mappedNoTxnDays)result.push({trigger:'MAPPED_NO_TXN',reason:`Đã map, chưa giao dịch sau ${settings.triggerThresholds.mappedNoTxnDays} ngày`});
 if(m.stage==='ACTIVATED')result.push({trigger:'FIRST_TXN',reason:'Chúc mừng giao dịch đầu tiên'});
 if(!['ORDERED','CHURNED'].includes(m.stage)){if(devices.some(d=>d.sim&&days(d.sim.expiresAt)<=0&&days(d.sim.expiresAt)>=-7))result.push({trigger:'SIM_EXPIRING',reason:'SIM sắp hết hạn trong 7 ngày'});if(devices.some(d=>d.batteryPct!==undefined&&d.batteryPct<=20))result.push({trigger:'BATTERY_LOW',reason:'Pin loa còn từ 20% trở xuống'});if(m.stats.txnAvg28d>0&&(1-m.stats.txn7d/m.stats.txnAvg28d)*100>=settings.triggerThresholds.txnDropPct)result.push({trigger:'TXN_DROP',reason:'Giao dịch giảm so với thói quen'});}
 return result;
}
export function nextCareAt(m:Merchant,lastTouch:string|undefined,at:Date,settings:Settings){const cadence=outboundCadence(m,at,settings),negative=cadence.value==='NEGATIVE'?sentimentFor(m,at).records.find(r=>r.value==='NEGATIVE'):undefined,base=negative&&(!lastTouch||lastTouch<negative.at)?negative.at:lastTouch;if(!base)return at;const days=negative&&lastTouch&&lastTouch>=negative.at?cadence.retryDays:cadence.days;return new Date(Math.max(at.getTime(),new Date(base).getTime()+days*86400000));}
export const sentimentTone:Record<HistoricalSentiment,string>={POSITIVE:'green',NEUTRAL:'gray',NEGATIVE:'red'};
