import type {TrustBand,RiskLevel,Segment,Merchant,Settings} from '../types/domain';
export const bandOf=(score:number,bands={highMin:70,mediumMin:40}):TrustBand=>score>=bands.highMin?'HIGH':score>=bands.mediumMin?'MEDIUM':'LOW';
export const levelOf=(score:number,levels={mediumMin:25,highMin:50,criticalMin:75}):RiskLevel=>score>=levels.criticalMin?'CRITICAL':score>=levels.highMin?'HIGH':score>=levels.mediumMin?'MEDIUM':'LOW';
// TODO(spec): Trust MEDIUM is classified with the low-Trust row until product defines a third matrix band.
export const segmentOf=(trust:number,risk:number,highMin=70):Segment=>trust>=highMin?(risk>=50?'SILENT_ALARM':'LOYAL'):(risk>=50?'RESCUE':'FRAGILE');
export const computeTrust=(b:Merchant['trust']['breakdown'],w:Settings['trustWeights'])=>Math.round(Object.entries(w).reduce((s,[k,v])=>s+b[k as keyof typeof b]*v/100,0));
