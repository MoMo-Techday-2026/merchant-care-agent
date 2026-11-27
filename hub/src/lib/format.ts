// Browser clock shifted onto the server's demo clock (captured from the first /merchants response), so "x ngày trước" and SLA countdowns agree with the server's `overdue`.
let skew=0,synced=false;
export const syncClock=(serverNow:string)=>{if(!synced){skew=Date.parse(serverNow)-Date.now();synced=true;}};
export const now=()=>new Date(Date.now()+skew);
export const num=(n:number)=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(n);
export const pct=(n:number)=>`${num(n)}%`;
export const date=(d?:string|null)=>d?new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(d)):'—';
export const shortDate=(d:string)=>new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(d));
export const relative=(d?:string|null)=>{if(!d)return'Chưa chăm sóc';const n=Math.floor((now().getTime()-new Date(d).getTime())/86400000);return n<=0?'Hôm nay':`${n} ngày trước`;};
export const duration=(n:number)=>`${Math.floor(n/60).toString().padStart(2,'0')}:${Math.floor(n%60).toString().padStart(2,'0')}`;
