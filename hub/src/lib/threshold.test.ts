import {describe,expect,it} from 'vitest';
import {cutPct,fmtThreshold as sharedFmt,THRESHOLD_CALIBRATION} from '@mca/shared';
import {approvedLine,auditLine,bandLabel,bellLine,costLine,countCell,cutOf,fmtThreshold,footnote,historyLine,impactLine,keptCell,lowCell,newProposalToast,noPendingLine,proposalKey,proposalTitle,queueHint,RULE} from './threshold';
import {approved,BANDS,calibration,OPS_BANDS,proposal,view} from './threshold.testkit';

describe('ngưỡng duyệt khả năng tự xử lý: số và chữ',()=>{
  it('the hub copies of the shared rule and formatters stay equal to shared',()=>{
    expect(RULE).toEqual({minLabels:THRESHOLD_CALIBRATION.minLabels,lowerLowPct:THRESHOLD_CALIBRATION.lowerLow*100,raiseTargetPct:THRESHOLD_CALIBRATION.raiseTarget*100,windowDays:THRESHOLD_CALIBRATION.windowDays});
    for(const v of [.5,.55,.6,.65,.653,.67,.7,.75,.85,1])expect([fmtThreshold(v),cutOf(v)]).toEqual([sharedFmt(v),cutPct(v)]);
    expect([fmtThreshold(.65),fmtThreshold(.7),fmtThreshold(.7-.05)]).toEqual(['65%','70%','65%']);
  });
  it('band table cells: illustrative counts named, empty cells as a dash',()=>{
    expect(BANDS.map(bandLabel)).toEqual(['Dưới 55%','55–59%','60–64%','65–69%','70–74%','75–79%','80–84%','Từ 85%']);
    expect([countCell(BANDS[3]!),keptCell(BANDS[3]!),lowCell(BANDS[3]!)]).toEqual(['51 (50 minh họa)','49 (96%)','87%']);
    expect(countCell(OPS_BANDS[6]!)).toBe('6');
    const empty={from:80,to:84,n:0,kept:0,rate:null,low:null,seeded:0,audit:0};
    expect([countCell(empty),keptCell(empty),lowCell(empty)]).toEqual(['—','—','—']);
  });
  it('proposal title, queue impact and its cost',()=>{
    const v=view();
    expect(proposalTitle(v.pending!)).toBe('Hệ thống đề xuất: hạ ngưỡng 70% → 65%');
    expect(impactLine(v.impact!)).toBe('Hàng chờ duyệt khả năng tự xử lý: 7 → 5 merchant');
    expect(costLine(v.pending!,v.impact!)).toBe('Không còn qua bước duyệt: 2 merchant; dự kiến gần như không có merchant nào bị xếp sai nhãn (ở dải 65–69%, Ops đổi nhãn AI ở 4% số lượt duyệt).'); // 2 × 4% = 0,08
    expect(costLine(v.pending!,{now:40,after:20,moved:20,changePct:15})).toBe('Không còn qua bước duyệt: 20 merchant; khoảng 3 merchant có thể bị xếp sai nhãn (ở dải 65–69%, Ops đổi nhãn AI ở 15% số lượt duyệt).');
    expect(costLine(proposal({direction:'raise',from:.7,to:.75}),{now:7,after:11,moved:4,changePct:19})).toBe('Quay lại bước duyệt: 4 merchant.');
    expect(costLine(v.pending!,{now:7,after:7,moved:0,changePct:4})).toMatch(/^Hàng chờ hiện tại không đổi/);
    expect(bellLine(v.pending!)).toBe('Đề xuất đổi ngưỡng duyệt khả năng tự xử lý 70% → 65%');
  });
  it('no pending proposal: says what happens next',()=>{
    const reverted=view({pending:null,impact:null,history:[proposal({status:'reverted',decidedAt:'2026-12-09T07:06:00Z',decidedBy:'VŨ THANH HÀ',revertedAt:'2026-12-09T07:08:00Z',revertedBy:'VŨ THANH HÀ'})]});
    expect(noPendingLine(reverted)).toBe('Vừa hoàn tác; hệ thống chỉ đề xuất lại sau lần Ops chốt nhãn tiếp theo.');
    expect(noPendingLine(view({pending:null,impact:null}))).toBe('Hệ thống sẽ đề xuất sau lần Ops chốt nhãn tiếp theo.');
    expect(noPendingLine(view({pending:null,impact:null,history:[proposal({status:'rejected',note:'Chờ thêm số liệu'})]}))).toMatch(/đã bị từ chối/);
    expect(noPendingLine(approved())).toBe('Chưa có đề xuất mới. Ngưỡng 65% đang phù hợp: ở 60–64% cận dưới 95% là 69%, chưa đạt 80% để hạ; ở 65–69% Ops giữ nhãn AI 96%, không cần nâng.');
  });
  it('review banner hint only while a proposal waits',()=>{
    expect(queueHint(view())).toBe('Hệ thống đề xuất hạ ngưỡng xuống 65%: hàng chờ còn 5 merchant nếu Admin duyệt.');
    expect(queueHint(approved())).toBeNull();
  });
  it('toast: never on first load, once per proposed value (a newer row with the same values is not news)',()=>{
    const v=view(),seen=proposalKey(v.pending);
    expect(seen).toBe('70|65');
    expect(newProposalToast(undefined,v)).toBeNull();
    expect(newProposalToast(null,v)).toBe('Hệ thống có đề xuất mới: hạ ngưỡng duyệt khả năng tự xử lý 70% → 65%');
    expect(newProposalToast(seen,v)).toBeNull();
    expect(newProposalToast(seen,view({pending:proposal({id:2,deciding:{from:65,to:69,n:52,kept:50,ratePct:96,lowPct:87}})}))).toBeNull(); // new numbers, same 70% → 65%
    expect(newProposalToast(seen,view({pending:proposal({id:3,direction:'raise',to:.75})}))).toBe('Hệ thống có đề xuất mới: nâng ngưỡng duyệt khả năng tự xử lý 70% → 75%');
    expect([newProposalToast(seen,approved()),proposalKey(approved().pending)]).toEqual([null,null]);
  });
  it('history lines name the person and the VN time; a reverted row names who undid it',()=>{
    expect(historyLine(approved().history[0]!)).toBe('Đã duyệt · 70% → 65% · Vũ Thanh Hà · 09/12 14:06');
    const undone=proposal({status:'reverted',decidedAt:'2026-12-09T07:06:00Z',decidedBy:'VŨ THANH HÀ',revertedAt:'2026-12-09T07:08:00Z',revertedBy:'ADMIN'});
    expect([historyLine(undone),approvedLine(undone)]).toEqual(['Đã hoàn tác · về 70% (đề xuất 70% → 65%) · Admin · 09/12 14:08','Đã duyệt bởi Vũ Thanh Hà lúc 09/12 14:06']);
  });
  it('footnote and audit line',()=>{
    const v=view();
    expect(footnote(v)).toEqual(['Chỉ tính lượt Ops tự chọn nhãn trong hàng chờ, gồm 59 lượt kiểm ngẫu nhiên. Hạ ngưỡng khi dải ngay dưới ngưỡng có từ 30 lượt và cận dưới 95% từ 80%; nâng khi dải ngay trên ngưỡng có từ 30 lượt và Ops giữ nhãn AI dưới 90%.',
      '6 lượt đổi nhãn ngoài hàng chờ chỉ để tham khảo, không tính.']);
    expect(footnote(view({calibration:calibration({audit:0,reference:0,stale:14})}))).toEqual([expect.stringMatching(/^Chỉ tính lượt Ops tự chọn nhãn trong hàng chờ\. /),'14 lượt cũ thuộc mô hình chấm nhãn trước nên không tính.']);
    expect(auditLine(v)).toBe('Mỗi ngày hệ thống chọn ngẫu nhiên 5% merchant trên ngưỡng (hôm nay 3 merchant) để Ops kiểm, đo độ chính xác của nhãn AI.');
    expect(auditLine(view({audit:{ratePct:0,today:0}}))).toMatch(/^Kiểm ngẫu nhiên đang tắt/);
  });
});
