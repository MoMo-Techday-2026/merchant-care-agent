import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {Plus,Search,RefreshCw,Info,X,ShieldCheck} from 'lucide-react';
import type {Group,MasterCatalogView,MasterRow} from '@mca/shared';
import {useMasterCatalog,useMasterData,useMerchants} from '../services/api';
import {CAPABILITY,careLabels,careTypes,confidenceText,confidenceTone,groupText} from '../lib/careLabels';
import {Badge,Button,EmptyState,ErrorState,Modal,PageTitle,Skeleton,StoreAvatar,Tabs,rowClick} from '../components/ui';
import Merchants from './Merchants';
import {useRoleStore} from '../stores';
import {can} from '../lib/permissions';
import {FieldSelect,PillSelect} from '../components/Filters';
import {useUrlState} from '../lib/urlState';
import {noShout} from '../lib/format';
import '../master-data.css';

// Read-only: rows arrive formatted and masked; search, filters and paging are server query params.
const SIZE=20,NONE='Chưa có dữ liệu',SOURCES=['Minh họa','Đăng ký từ form'];
const tagTone=(use:string)=>use==='Phân nhóm'?'purple':use==='Guardrail'?'red':use==='Cần duyệt'?'orange':use==='Khóa nối'?'blue':use==='Onboarding'||use==='Không sử dụng'?'gray':'green';
/** Names stay as stored; only how they are shown drops all-caps ("BÀ BA BÁN BÁNH" → "Bà Ba Bán Bánh"). */
const NAME_FIELDS=new Set(['storeName','ownerName']);
const at=(values:Record<string,string>,key:string)=>{const v=values[key];return v===undefined?NONE:NAME_FIELDS.has(key)?noShout(v):v;};
/** Nhóm 12 ML prediction: điểm tính bằng công thức trên dữ liệu mẫu, gắn nhãn minh họa ở tiêu đề nhóm (danh mục, bảng raw, hồ sơ). */
const Illustrative=({group}:{group:number})=>group===12?<Badge tone="gray">minh họa</Badge>:null;
const GroupTag=({row}:{row:MasterRow})=><><Badge tone="gray">{groupText(row)}</Badge>{row.confidence&&<Badge tone={confidenceTone(row.confidence.level)}>{confidenceText(row.confidence)}</Badge>}</>;

/** Dữ liệu merchant: tab Mức khẩn (danh sách merchant, trước là trang Merchant riêng; mức khẩn A Khẩn / B Cần theo dõi / C Ổn định, biểu đồ số merchant mỗi nhóm theo ngày,
 * bảng có thêm cột Mức độ tự xử lý A/B/C) + Bảng raw dữ liệu + Danh mục nhóm dữ liệu. Tab Mức độ tự xử lý đã bỏ: link cũ ?tab=merchants mở tab Mức khẩn.
 * Mỗi tab giữ quyền cũ của nó: CS, Sale/FO chỉ thấy tab danh sách; bảng raw và danh mục chỉ Ops, Admin. Tab nằm trên URL (?tab=urgent|master|catalog). */
const LIST_TABS:Record<string,[string,string]>={urgent:['Mức khẩn','Để xem mức độ ưu tiên của merchant cần chăm sóc.']};
export default function MasterData(){
 const role=useRoleStore(s=>s.role),[params]=useSearchParams(),raw=can(role,'master-data');
 const tabs=[...(can(role,'merchants')?Object.entries(LIST_TABS).map(([k,[t]])=>[k,t]):[]),...(raw?[['master','Bảng raw dữ liệu'],['catalog','Danh mục nhóm dữ liệu']]:[])];
 const asked=params.get('tab')==='merchants'?'urgent':params.get('tab'); // tab Mức độ tự xử lý cũ
 const tab=tabs.find(t=>t[0]===asked)?.[0]??tabs[0]?.[0]??'urgent';
 return <>
  <PageTitle title="Dữ liệu merchant" actions={raw?<a className="btn btn-primary" href="/m4b/register"><Plus size={15}/> Đăng ký cửa hàng</a>:undefined}/>
  <Tabs items={tabs} value={tab}/>
  {LIST_TABS[tab]?<div className="section-gap"><p className="tab-desc">{LIST_TABS[tab][1]}</p><Merchants key={tab} embedded urgency={tab==='urgent'}/></div>:<RawData tab={tab==='catalog'?'catalog':'master'}/>}
 </>;
}

function RawData({tab}:{tab:'master'|'catalog'}){
 // Bộ lọc, trang và tab nằm trên URL: mở trang khác rồi quay lại vẫn giữ nguyên
 const [,setParams]=useSearchParams();
 const [q]=useUrlState('q'),[source]=useUrlState('nguon'),[groupUrl]=useUrlState('nhom'),[pageUrl,setPageUrl]=useUrlState('trang','1');
 const [input,setInput]=useState(q),group=(['A','B','C'].includes(groupUrl)?groupUrl:'') as Group|'',page=Math.max(1,Number(pageUrl)||1);
 const setPage=(n:number|((p:number)=>number))=>setPageUrl(String(typeof n==='function'?n(page):n));
 const [selected,setSelected]=useState<MasterRow|null>(null),[activeGroup,setActiveGroup]=useState(0); // 0 = nhóm đầu danh sách
 const scrollRef=useRef<HTMLDivElement>(null),groupRefs=useRef<Record<number,HTMLTableCellElement|null>>({});
 const catalog=useMasterCatalog(),data=useMasterData({q:q||undefined,source:source||undefined,group:group||undefined,page,size:SIZE});
 const merchants=useMerchants().data?.items,industries=new Map(merchants?.map(m=>[m.id,m.industry])); // màu ảnh đại diện theo loại hình, giống tab Mức khẩn
 useEffect(()=>{if(input===q)return;const t=setTimeout(()=>{const n=new URLSearchParams(window.location.search);if(input)n.set('q',input);else n.delete('q');n.delete('trang');setParams(n,{replace:true});},300);return()=>clearTimeout(t);},[input]); // eslint-disable-line react-hooks/exhaustive-deps -- đọc URL lúc hết giờ: setParams của lần render cũ giữ tham số cũ, đè mất Nhóm/Nguồn/tab vừa chọn
 const setFilter=(key:'nhom'|'nguon',v:string)=>setParams(prev=>{const n=new URLSearchParams(prev);if(v)n.set(key,v);else n.delete(key);n.delete('trang');return n;},{replace:true});
 function goToGroup(id:number){const box=scrollRef.current,head=groupRefs.current[id];if(!box||!head)return;const fixed=box.querySelector<HTMLElement>('.m4b-frozen-column');box.scrollTo({left:Math.max(0,head.getBoundingClientRect().left-box.getBoundingClientRect().left+box.scrollLeft-(fixed?.offsetWidth??260)),behavior:'smooth'});setActiveGroup(id);}
 function clear(){setInput('');setParams(prev=>{const n=new URLSearchParams(prev);['q','nhom','nguon','trang'].forEach(k=>n.delete(k));return n;},{replace:true});}
 const cat=catalog.data;
 if(catalog.isPending)return <Skeleton/>;
 if(!cat)return <ErrorState onRetry={()=>void catalog.refetch()}/>;
 // Nhóm hiện theo thứ tự danh mục (ML prediction đầu tiên) và đánh số theo vị trí; cột của bảng raw đi theo đúng thứ tự nhóm
 const fieldsOf=(id:number)=>cat.fields.filter(f=>f.group===id),no=new Map(cat.groups.map((g,i)=>[g.id,i+1])),fields=cat.groups.flatMap(g=>fieldsOf(g.id)),active=activeGroup||cat.groups[0]!.id,total=data.data?.total??0,pages=Math.max(1,Math.ceil(total/SIZE));
 return <div className="m4b-ops-main m4b-master-main">
  {tab==='catalog'?<div className="m4b-catalog">
   <div className="m4b-catalog-toolbar"><div><h2>{cat.groups.length} nhóm · {cat.fields.length} trường dữ liệu</h2><p>Định nghĩa dữ liệu, nguồn phụ thuộc và mục đích sử dụng.</p></div></div>
   <div className="m4b-catalog-layout"><nav className="m4b-catalog-index" aria-label="Danh mục nhóm dữ liệu">{cat.groups.map(g=><a key={g.id} href={'#catalog-group-'+g.id}><span>{no.get(g.id)}</span>{g.short}<small>{fieldsOf(g.id).length}</small></a>)}</nav>
    <div className="m4b-catalog-sections">{cat.groups.map(g=><section key={g.id} id={'catalog-group-'+g.id} className="m4b-catalog-group"><header><span className="m4b-section-icon">{no.get(g.id)}</span><div><h2>{g.name}</h2></div><Illustrative group={g.id}/><Badge tone="gray">{fieldsOf(g.id).length} trường</Badge></header>
     <div className="m4b-table-scroll"><table aria-label={'Danh mục nhóm '+no.get(g.id)}><thead><tr><th>Trường dữ liệu</th><th>Nguồn / hệ thống</th><th>Mục đích sử dụng</th><th>Quy tắc & giới hạn</th></tr></thead><tbody>{fieldsOf(g.id).map(f=><tr key={f.key}><td><strong>{f.label}</strong>{f.unit&&<small>{f.unit}</small>}</td><td>{f.source}</td><td><Badge tone={tagTone(f.use)}>{f.use}</Badge></td><td>{f.rule}</td></tr>)}</tbody></table></div></section>)}</div></div>
  </div>:<>
   <section className="m4b-dataset m4b-master-dataset"><div className="m4b-data-toolbar"><label className="m4b-search"><Search size={18}/><input aria-label="Tìm merchant" placeholder="Tên cửa hàng, MID, chủ ví, quận / huyện…" value={input} maxLength={100} onChange={e=>setInput(e.target.value)}/>{input&&<button aria-label="Xóa tìm kiếm" onClick={()=>setInput('')}><X size={15}/></button>}</label>
    <PillSelect label={CAPABILITY} value={group} options={[['','Tất cả'],...careTypes.map(g=>[g,careLabels[g]] as [string,string])]} onChange={v=>setFilter('nhom',v)}/>
    <PillSelect label="Nguồn" value={source} options={[['','Tất cả'],...SOURCES.map(v=>[v,v] as [string,string])]} onChange={v=>setFilter('nguon',v)}/>
    <button className="m4b-icon" onClick={()=>void data.refetch()} disabled={data.isFetching} aria-label="Đồng bộ dữ liệu"><RefreshCw size={17}/></button></div>
    <div className="m4b-master-context"><span><Badge tone="purple">1 hàng / merchant</Badge>{total} merchant · {cat.fields.length} trường · {cat.groups.length} nhóm</span><span>Cuộn ngang để xem toàn bộ trường</span></div>
    <div className="m4b-group-jumps"><span>Cuộn đến nhóm</span><nav aria-label="Cuộn ngang đến nhóm dữ liệu">{cat.groups.map(g=><button key={g.id} aria-label={'Đến nhóm '+no.get(g.id)+': '+g.name} className={active===g.id?'active':''} onClick={()=>goToGroup(g.id)}>{no.get(g.id)}. {g.short}</button>)}</nav></div>
    {data.isPending?<Skeleton/>:!data.data?<ErrorState onRetry={()=>void data.refetch()}/>:data.data.items.length?<>
     <div className="m4b-table-scroll m4b-master-scroll" ref={scrollRef}><table className="m4b-record-table m4b-master-table" aria-label="Merchant Master Data"><thead>
      <tr className="m4b-master-group-row"><th rowSpan={2} className="m4b-frozen-column">Merchant / MID<small>Định danh duy nhất của mỗi hàng</small></th>{cat.groups.map(g=><th key={g.id} colSpan={fieldsOf(g.id).length} ref={el=>{groupRefs.current[g.id]=el;}} className="m4b-master-group"><div><span>NHÓM {no.get(g.id)}</span>{g.name}<Illustrative group={g.id}/><small>{fieldsOf(g.id).length} trường</small></div></th>)}<th rowSpan={2}>Hồ sơ chi tiết</th></tr>
      <tr className="m4b-master-field-row">{fields.map(f=><th key={f.key} title={f.rule}><div>{f.label}<Info size={12}/></div><small>{f.unit||f.use}</small></th>)}</tr>
     </thead><tbody>{data.data.items.map(r=><tr key={r.id} data-mid={r.id} className="row-click" onClick={e=>rowClick(e,r,setSelected)}>
      <td className="m4b-frozen-column"><button className="m4b-merchant-cell" onClick={()=>setSelected(r)}><StoreAvatar name={r.storeName} industry={industries.get(r.id)}/><span><strong>{noShout(r.storeName)}</strong><small className="m4b-cell-meta"><code>{r.id}</code><GroupTag row={r}/></small></span></button></td>
      {fields.map(f=><td key={f.key} className={at(r.values,f.key)===NONE?'m4b-missing':''}>{at(r.values,f.key)}</td>)}
      <td><button className="m4b-outline" aria-label={'Xem '+noShout(r.storeName)} onClick={()=>setSelected(r)}>Xem hồ sơ</button></td></tr>)}</tbody></table></div>
     <div className="m4b-table-footer"><span>Hiển thị {(page-1)*SIZE+1}–{(page-1)*SIZE+data.data.items.length} / {total} merchant</span><div><button disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Trước</button><b>{page} / {pages}</b><button disabled={page>=pages} onClick={()=>setPage(p=>p+1)}>Tiếp</button></div></div>
    </>:<EmptyState title="Chưa có merchant phù hợp" text="Thử đổi từ khóa hoặc bộ lọc." action={<Button onClick={clear}>Xóa bộ lọc</Button>}/>}
   </section>
   <div className="m4b-ops-notes"><div><Info size={17}/><p><strong>Giữ cùng một hàng theo MID.</strong> Merchant có nhiều cửa hàng được ghi rõ mã cửa hàng trong từng ô dữ liệu. Các giá trị chưa quan sát hiển thị “{NONE}”.</p></div><div><ShieldCheck size={17}/><p><strong>Tra cứu định nghĩa.</strong> Tab Danh mục nhóm dữ liệu tập trung đủ {cat.groups.length} nhóm, các trường, nguồn và quy tắc sử dụng.</p></div></div>
  </>}
  {selected&&<MerchantDrawer row={selected} catalog={cat} initialGroup={active} onClose={()=>setSelected(null)}/>}
 </div>;
}

function MerchantDrawer({row,catalog,initialGroup,onClose}:{row:MasterRow;catalog:MasterCatalogView;initialGroup:number;onClose:()=>void}){
 const [groupId,setGroupId]=useState(initialGroup),[code,setCode]=useState(row.stores[0]?.code??'');
 const group=catalog.groups.find(g=>g.id===groupId)??catalog.groups[0],values=row.stores.find(s=>s.code===code)?.values??row.values;
 return <Modal open drawer onClose={onClose} title={noShout(row.storeName)} description={row.id}><div className="m4b-drawer-body">
  <div className="m4b-drawer-meta">{row.source&&<Badge tone={row.source==='Minh họa'?'gray':'green'}>{row.source}</Badge>}<GroupTag row={row}/><Badge tone="gray">{row.stores.length} cửa hàng</Badge></div>
  <div className="m4b-drawer-selects"><div className="field"><span>Nhóm dữ liệu</span><FieldSelect label="Nhóm trong hồ sơ" value={String(group.id)} options={catalog.groups.map((g,i)=>[String(g.id),`${i+1}. ${g.name}`] as [string,string])} onChange={v=>setGroupId(Number(v))}/></div>
   {row.stores.length>0&&<div className="field"><span>Cửa hàng</span><FieldSelect label="Cửa hàng trong hồ sơ" value={code} options={row.stores.map(s=>[s.code,`${s.code} · ${at(s.values,'storeName')}`] as [string,string])} onChange={setCode}/></div>}</div>
  <div className="m4b-drawer-content"><h3>{group.name} <Illustrative group={group.id}/></h3>{catalog.fields.filter(f=>f.group===group.id).map(f=><div className="m4b-detail-field" key={f.key}><div><strong>{f.label}</strong><Badge tone={tagTone(f.use)}>{f.use}</Badge></div><div className={at(values,f.key)===NONE?'m4b-missing':''}>{at(values,f.key)}</div><p>{f.rule}</p><small>{f.source} · {f.unit||'Theo hồ sơ'} · {f.scope==='merchant'?'Cấp MID':'Cấp cửa hàng'}</small></div>)}</div>
 </div></Modal>;
}
