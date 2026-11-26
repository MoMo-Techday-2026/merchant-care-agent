import type {AppEvent,DailyTxn,Merchant} from '../types/domain';
const numberFormat=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2});
const num=(value:number)=>numberFormat.format(value);
const dayFormat=new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',timeZone:'Asia/Ho_Chi_Minh'});
import type {MapRecord} from './merchant-map';

const DAY=86400000;
export const inMapWindow=(value:string|undefined,days:number,at:Date)=>{
 if(!value)return false;const age=at.getTime()-new Date(value).getTime();return age>=0&&age<days*DAY;
};
const dayLabel=(value:string)=>dayFormat.format(new Date(value));
const money=(value:number)=>`${num(value)}đ`;
const dayKey=(value:string)=>value.slice(0,10).replaceAll('-','');
const transactionStamp=(m:Merchant,value:string,minutes:number,days:number,at:Date)=>{
 const floor=Math.max(at.getTime()-days*DAY+1,new Date(m.accountOpenedAt||m.milestones.orderedAt).getTime(),m.milestones.firstTxnAt?new Date(m.milestones.firstTxnAt).getTime():0);
 return new Date(Math.max(new Date(value).getTime()-minutes*60000,floor)).toISOString();
};
function weekKey(value:string){const date=new Date(value.slice(0,10)+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);return date.toISOString().slice(0,10);}

/** Presentation observations derived from exactly the same daily ledger as the profile chart.
 * Time buckets and payment samples are an explicit deterministic decomposition of the mock totals.
 * They are not extra payments, extra GMV, or a second source of transactional truth.
 */
export function transactionObservations(m:Merchant,series:DailyTxn[],days:number,at:Date):MapRecord[]{
 const opened=m.accountOpenedAt||m.milestones.orderedAt;
 const rows=series.filter(d=>inMapWindow(d.date,days,at)&&(!opened||d.date>=opened));
 if(!rows.length)return[];
 const result:MapRecord[]=[],totalId=`TXN-${m.id}`,totalCount=rows.reduce((s,d)=>s+d.count,0),totalAmount=rows.reduce((s,d)=>s+d.amount,0),weeks=new Map<string,DailyTxn[]>();
 for(const row of rows){const week=weekKey(row.date);weeks.set(week,[...(weeks.get(week)||[]),row]);}
 result.push({id:totalId,label:`${num(totalCount)} giao dịch / ${days}N`,detail:`Doanh số ${money(totalAmount)} trong ${rows.length} ngày có dữ liệu. Tổng lấy trực tiếp từ chuỗi giao dịch trong hồ sơ. Các khung giờ và biên nhận bên dưới là phân rã mô phỏng của cùng tổng, không cộng thêm vào doanh số.`,at:rows.at(-1)!.date,state:totalCount?'ok':'info',source:'Giao dịch',branch:'Tổng quan doanh số',metric:money(totalAmount),transactionCount:totalCount,amount:totalAmount,recordType:'TOTAL'});
 for(const [week,entries] of weeks){const id=`WEEK-${m.id}-${week}`,count=entries.reduce((s,d)=>s+d.count,0),amount=entries.reduce((s,d)=>s+d.amount,0);result.push({id,label:`Tuần ${dayLabel(week+'T07:30:00Z')}`,detail:`${num(count)} GD · ${money(amount)} từ ${entries.length} ngày trong cửa sổ đang chọn. Đối chiếu với các tổng ngày liên kết.`,at:entries.at(-1)!.date,state:count?'ok':'info',source:'Giao dịch',branch:'Xu hướng theo tuần',metric:`${num(count)} GD`,transactionCount:count,amount,recordType:'PERIOD',relatedIds:entries.map(d=>`DAY-${m.id}-${dayKey(d.date)}`)});}
 for(const row of rows){const key=dayKey(row.date),dailyId=`DAY-${m.id}-${key}`,weekId=`WEEK-${m.id}-${weekKey(row.date)}`;
  result.push({id:dailyId,label:`Doanh số ${dayLabel(row.date)}`,detail:`${num(row.count)} giao dịch thành công · ${money(row.amount)}. ${row.count?'Tổng gốc của ngày, đối chiếu được với hồ sơ giao dịch.':'Không phát sinh giao dịch; giữ nguyên trạng thái trước kích hoạt, ngủ đông hoặc sau churn.'}`,at:row.date,state:row.count?'ok':'info',source:'Giao dịch',branch:'Doanh số theo ngày',metric:`${num(row.count)} GD`,transactionCount:row.count,amount:row.amount,recordType:'DAY',relatedIds:[totalId,weekId]});
  if(!row.count)continue;
  // Integer count allocation and residual amount preserve the source total exactly.
  const counts=[Math.floor(row.count*.3),Math.floor(row.count*.4),0];counts[2]=row.count-counts[0]-counts[1];const amounts=[Math.floor(row.amount*counts[0]/row.count),Math.floor(row.amount*counts[1]/row.count),0];amounts[2]=row.amount-amounts[0]-amounts[1];
  const labels=['Buổi sáng','Giữa ngày','Đầu giờ chiều'];
  counts.forEach((count,i)=>{if(!count)return;result.push({id:`BUCKET-${m.id}-${key}-${i}`,label:`${labels[i]} · ${dayLabel(row.date)}`,detail:`${num(count)} giao dịch · ${money(amounts[i])}. Phân bổ khung giờ giả lập từ tổng ngày ${dayLabel(row.date)}; ba khung cộng lại đúng ${num(row.count)} GD / ${money(row.amount)}.`,at:transactionStamp(m,row.date,[300,150,10][i],days,at),state:'ok',source:'Giao dịch',branch:'Khung giờ bán hàng',metric:money(amounts[i]),transactionCount:count,amount:amounts[i],recordType:'BUCKET',relatedIds:[dailyId]});});
  const sampleCount=Math.min(2,row.count),averageAmount=Math.floor(row.amount/row.count),variant=(Number(m.id.slice(2))+Number(key.slice(-2)))%7;
  const sampleAmounts=sampleCount===1?[row.amount]:[Math.floor(averageAmount*(.6+variant*.1)),0];
  if(sampleCount===2)sampleAmounts[1]=(row.count===2?row.amount:averageAmount*2)-sampleAmounts[0];
  for(let i=0;i<sampleCount;i++)result.push({id:`PAY-${m.id}-${key}-${i+1}`,label:`Biên nhận ${key.slice(4)}-${i+1}`,detail:`Thanh toán QR thành công · ${money(sampleAmounts[i])}. Biên nhận minh họa lấy từ phân rã của tổng ngày; không phải giao dịch bổ sung. Không hiển thị thông tin người trả tiền.`,at:transactionStamp(m,row.date,220-i*100,days,at),state:'ok',source:'Giao dịch',branch:'Biên nhận thanh toán',metric:money(sampleAmounts[i]),transactionCount:1,amount:sampleAmounts[i],recordType:'PAYMENT',relatedIds:[dailyId]});
  const remaining=row.count-sampleCount,sampleTotal=sampleAmounts.reduce((sum,value)=>sum+value,0);if(remaining)result.push({id:`REMAINDER-${m.id}-${key}`,label:`${num(remaining)} GD còn lại · ${dayLabel(row.date)}`,detail:`${num(remaining)} giao dịch còn lại · ${money(row.amount-sampleTotal)}. Cộng với ${sampleCount} biên nhận mẫu bằng đúng tổng ngày.`,at:transactionStamp(m,row.date,5,days,at),state:'ok',source:'Giao dịch',branch:'Phần giao dịch còn lại',metric:money(row.amount-sampleTotal),transactionCount:remaining,amount:row.amount-sampleTotal,recordType:'REMAINDER',relatedIds:[dailyId]});
 }
 return result.filter(r=>inMapWindow(r.at,days,at));
}

const screenSteps:Record<string,string[]>={
 'Trang chủ ĐTMM':['Khởi tạo lượt xem tổng quan','Tải dữ liệu kinh doanh','Hiển thị trạng thái loa','Hoàn tất lượt xem tổng quan'],
 'Lịch sử GD':['Mở danh sách giao dịch','Chọn bộ lọc thời gian','Xem chi tiết biên nhận','Hoàn tất xem lịch sử'],
 'Rút tiền':['Mở luồng rút tiền','Xem tài khoản nhận tiền đã che','Kiểm tra điều kiện thao tác','Hiển thị kết quả thao tác'],
 'Cài đặt loa':['Mở chi tiết thiết bị','Đọc trạng thái kết nối','Kiểm tra thao tác cấu hình','Hiển thị phản hồi của loa'],
 'Hướng dẫn/FAQ':['Mở nội dung hướng dẫn','Xem các bước xử lý','Đọc phần lưu ý','Kết thúc lượt đọc hướng dẫn'],
 'Chat Moni':['Mở khung Moni','Xem ngữ cảnh vấn đề','Hiển thị hướng dẫn Moni','Ghi nhận kết quả hội thoại'],
 'Tài khoản':['Mở thiết lập tài khoản','Kiểm tra trạng thái xác thực','Xem bước xác nhận','Hiển thị kết quả xác thực'],
 'Báo lỗi':['Mở biểu mẫu báo lỗi','Đọc loại lỗi gặp phải','Xem hướng dẫn xử lý','Ghi nhận trạng thái lỗi'],
};
/** Separate detail observations keep the authored 30-day scoring evidence unchanged. */
export function appObservations(events:AppEvent[],days:number,at:Date):MapRecord[]{
 const records:MapRecord[]=[];
 for(const event of events.filter(e=>inMapWindow(e.at,days,at))){
  records.push({id:event.id,label:event.action,detail:`${event.screen} · ${event.result==='FAILED'?'Thao tác thất bại':event.result==='SUCCESS'?'Thao tác thành công':'Ghi nhận lượt xem'}. Sự kiện nghiệp vụ gốc ${event.id}.`,at:event.at,state:event.result==='FAILED'?'error':event.result==='SUCCESS'?'ok':'info',source:'In-app',branch:event.screen,relatedIds:[]});
  const steps=screenSteps[event.screen]||['Mở nội dung','Đọc dữ liệu','Xem phản hồi','Kết thúc lượt xem'];
  steps.forEach((step,i)=>{const stamp=new Date(new Date(event.at).getTime()-(steps.length-i)*12000).toISOString();if(!inMapWindow(stamp,days,at))return;records.push({id:`${event.id}:DETAIL-${i+1}`,label:step,detail:`${event.screen} · ${event.action}. Quan sát chi tiết mô phỏng theo ${event.id}; không tạo thêm lượt mở app, lỗi hay lần tự xử lý để chấm điểm.`,at:stamp,state:i===steps.length-1?(event.result==='FAILED'?'error':event.result==='SUCCESS'?'ok':'info'):'info',source:'Chi tiết in-app',branch:event.screen,relatedIds:[event.id]});});
 }
 return records;
}
