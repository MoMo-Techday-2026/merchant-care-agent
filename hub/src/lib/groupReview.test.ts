import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {reviewChoice} from './groupReview';
import {ReviewBanner} from '../components/GroupReview';
import GroupPill from '../components/GroupPill';

describe('Duyệt khả năng tự xử lý: không chọn sẵn',()=>{
  it('nothing is ready until the person picks a group',()=>{
    expect(reviewChoice(null,'B')).toMatchObject({ready:false,button:'Chọn một mục để chốt',noteLabel:'Ghi chú'});
  });
  it('picking the AI group: one click, optional note with a default reason',()=>{
    expect(reviewChoice('B','B')).toEqual({ready:true,button:'Đồng ý: Cần hướng dẫn',noteLabel:'Ghi chú (không bắt buộc)',placeholder:'Đồng ý với AI',fallbackReason:'Đồng ý với AI'});
  });
  it('picking another group: the reason is required (no default)',()=>{
    const c=reviewChoice('A','B');
    expect(c).toMatchObject({ready:true,button:'Chốt: Tự làm được',noteLabel:'Lý do chọn khác AI (bắt buộc)'});
    expect(c.fallbackReason).toBeUndefined();
  });
  it('GroupReview preselects nothing, sends explicit and marks the label inside the action',()=>{
    const src=readFileSync('hub/src/components/GroupReview.tsx','utf8');
    expect(src).not.toMatch(/pick \?\? ai/);
    expect(src).toMatch(/overrideCareType\(id, chosen, r, by, true\)\.then\(x => \(markLabel\(\), x\)\)/);
    expect(src).not.toMatch(/Nhóm đã chốt không tự đổi theo mô hình nữa/);
  });
});

describe('ReviewBanner',()=>{
  it('names the random audits and shows the threshold hint',()=>{
    const html=renderToStaticMarkup(h(ReviewBanner,{count:8,auditCount:3,hint:h('p',{className:'review-hint'},'Ngưỡng duyệt hiện tại 70%'),onStart:()=>{}}));
    expect(html).toContain('8 merchant chờ duyệt khả năng tự xử lý');
    expect(html).toContain('Trong đó có 3 merchant được chọn ngẫu nhiên trên ngưỡng để kiểm độ chính xác của nhãn AI.');
    expect(html).toContain('Ngưỡng duyệt hiện tại 70%');
    expect(html).toContain('(độ tin cậy dưới ngưỡng duyệt)');
    expect(renderToStaticMarkup(h(ReviewBanner,{count:2,onStart:()=>{}}))).not.toContain('ngẫu nhiên');
  });
});

describe('GroupPill (khả năng tự xử lý)',()=>{
  it('shows the value in words in one neutral style, never the A/B/C letter of the urgency group',()=>{
    const html=renderToStaticMarkup(h(GroupPill,{m:{group:'B',lean:'A'}}));
    expect(html).toBe('<span class="group-pill" title="Khả năng tự xử lý: Cần hướng dẫn, nghiêng tự làm được" aria-label="Khả năng tự xử lý: Cần hướng dẫn, nghiêng tự làm được">Cần hướng dẫn</span>');
    for(const [g,w] of [['A','Tự làm được'],['C','Cần làm giúp']] as const)expect(renderToStaticMarkup(h(GroupPill,{m:{group:g}}))).toMatch(new RegExp(`>${w}</span>$`));
  });
});
