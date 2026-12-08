import {describe,expect,it} from 'vitest';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ThresholdView} from '@mca/shared';
import {ThresholdPanel} from './ThresholdCard';
import {approved,calibration,OPS_BANDS,proposal,RATIONALE,view} from '../lib/threshold.testkit';

const render=(v:ThresholdView,o:{admin?:boolean;dirty?:boolean}={})=>renderToStaticMarkup(h(ThresholdPanel,{v,admin:o.admin??true,dirty:o.dirty??false,busy:false,
  onApprove:()=>{},onReject:()=>Promise.resolve(),onRevert:()=>{}}));
const buttons=(html:string)=>[...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m=>({tag:m[0],text:m[1]!.replace(/<[^>]+>/g,'')}));
const states:[string,ThresholdView][]=[['pending',view()],['agent writing',view({pending:proposal({agentStatus:'pending',rationaleBy:'template'})})],['approved',approved()]];

describe('ThresholdPanel',()=>{
  it('Admin sees the pending proposal with Duyệt / Từ chối, the agent rationale, the queue impact and its cost',()=>{
    const html=render(view());
    expect(html).toContain('Hệ thống đề xuất: hạ ngưỡng 70% → 65%');
    expect(html).toContain(RATIONALE);
    expect(html).toMatch(/<span class="ai-tag">AI điều phối<\/span>/);
    expect(html).toContain('Hàng chờ duyệt khả năng tự xử lý: 7 → 5 merchant');
    expect(html).toContain('Không còn qua bước duyệt: 2 merchant; dự kiến gần như không có merchant nào bị xếp sai nhãn');
    expect(html).toContain('Tạo lúc 09/12 14:05');
    expect(html).toContain('Ngưỡng hiện tại: <b>70%</b>. Merchant có độ tin cậy dưới ngưỡng này cần Ops duyệt khả năng tự xử lý.');
    expect(html).not.toMatch(/\d,\d\d/); // one unit on the card: percent, never 0,70
    const approve=buttons(html).find(b=>b.text==='Duyệt')!;
    expect(approve.tag).not.toMatch(/disabled/);
    expect(buttons(html).map(b=>b.text)).toContain('Từ chối');
    expect(html).not.toContain('Chỉ Admin được duyệt');
  });
  it('Duyệt waits while the settings form has unsaved changes',()=>{
    const html=render(view(),{dirty:true});
    expect(buttons(html).find(b=>b.text==='Duyệt')!.tag).toMatch(/disabled/);
    expect(html).toContain('Lưu cấu hình hoặc bấm Hoàn tác ở thanh lưu bên dưới trước khi duyệt đề xuất.');
  });
  it('Ops sees the proposal but cannot decide',()=>{
    const html=render(view(),{admin:false});
    expect(html).toContain('Chỉ Admin được duyệt đề xuất này.');
    expect(buttons(html)).toEqual([]);
  });
  it('while the agent writes, no rationale and no tag yet',()=>{
    const html=render(states[1]![1]);
    expect(html).toContain('AI điều phối đang viết lý do…');
    expect(html).not.toContain(RATIONALE);
    expect(html).not.toContain('class="ai-tag"');
  });
  it('a template rationale carries no agent tag',()=>{
    expect(render(view({pending:proposal({rationaleBy:'template',agentStatus:'fallback'})}))).not.toContain('class="ai-tag"');
  });
  it('the "minh họa" badge only when the numbers include illustrative history',()=>{
    expect(render(view())).toMatch(/<span[^>]*class="badge gray"[^>]*>minh họa<\/span>/);
    const real=render(view({illustrative:false,calibration:calibration({bands:OPS_BANDS,seeded:0}),pending:proposal({illustrative:false})}));
    expect(real).not.toContain('minh họa');
  });
  it('band table highlights the deciding band',()=>{
    const html=render(view());
    expect(html).toMatch(/<tr class="deciding-row"><td>65–69%<\/td><td>51 \(50 minh họa\)<\/td><td>49 \(96%\)<\/td><td>87%<\/td><\/tr>/);
    expect(html).toContain('<th>Độ tin cậy</th><th>Số lượt duyệt</th><th>Ops giữ nhãn AI</th><th>Cận dưới 95%</th>');
    expect(render(approved())).not.toContain('deciding-row');
  });
  it('Hoàn tác only on the revertable row, only for Admin',()=>{
    const v=approved();
    v.history.push(proposal({id:0,status:'rejected',decidedAt:'2026-12-08T07:00:00Z',decidedBy:'VŨ THANH HÀ',note:'Chờ thêm số liệu'}));
    const html=render(v);
    expect(buttons(html).filter(b=>b.text.startsWith('Hoàn tác'))).toEqual([expect.objectContaining({text:'Hoàn tác về 70%'})]);
    expect(html).not.toContain('Lưu cấu hình hoặc bấm Hoàn tác');
    expect(html).toContain('Lý do: Chờ thêm số liệu');
    expect(html).toContain('Chưa có đề xuất mới.');
    expect(buttons(render(v,{admin:false}))).toEqual([]);
    const dirty=render(v,{dirty:true});
    expect(buttons(dirty).find(b=>b.text==='Hoàn tác về 70%')!.tag).toMatch(/disabled/);
    expect(dirty).toContain('Lưu cấu hình hoặc bấm Hoàn tác ở thanh lưu bên dưới trước khi hoàn tác ngưỡng.');
  });
  it('lives inside the rules form: no <form>, every button is type="button", anchor for the banner link',()=>{
    for(const [,v] of states)for(const admin of [true,false]){
      const html=render(v,{admin});
      expect(html).not.toContain('<form');
      for(const b of buttons(html))expect(b.tag).toMatch(/^<button type="button"/);
      expect(html).toMatch(/^<div id="nguong-duyet">/);
    }
  });
  it('production wording only',()=>{
    for(const [,v] of states)for(const admin of [true,false])expect(render(v,{admin})).not.toMatch(/demo|mock|giả lập|seed|threshold|calibrat|Care lead/i);
  });
});
