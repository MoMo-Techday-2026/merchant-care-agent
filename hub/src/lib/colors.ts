export const channelColors:Record<string,string>={AI_CALL:'#7759D2',TELESALE:'#3F8FED',FIELD:'#007F6F',SOUNDBOX:'#A82E14',INAPP:'#FF0077'};
/** Khả năng tự xử lý: one neutral tone for all three values, so it never reads as the urgency colours (red / orange / blue). */
export const GROUP_TONE:Record<string,string>={A:'gray',B:'gray',C:'gray'};
export const toneOf=(s:string)=> GROUP_TONE[s] ?? (/CRITICAL|FAILED|CHURNED|RESCUE|CHURN_INTENT|P1|REJECTED/.test(s)?'red':/HIGH_VALUE|P2|UNMAPPED|MEDIUM|NEEDS_REVIEW|PENDING_APPROVAL|FRAGILE|DORMANT/.test(s)?'orange':/COMPLETED|ACTIVE|ACTIVATED|SUCCEEDED|NOTIFIED|CLOSED|DONE|LOYAL|HIGH$/.test(s)?'green':/AI_CALL|SILENT_ALARM|HOLDOUT/.test(s)?'purple':/LOW|CANCELLED|DO_NOT_CALL/.test(s)?'gray':'blue');

export const channelTextColors:Record<string,string>={AI_CALL:'#6444ad',TELESALE:'#245f9a',FIELD:'#007366',SOUNDBOX:'#973219',INAPP:'#D6006A'};
