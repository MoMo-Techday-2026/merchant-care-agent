import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {Plus,Search,RefreshCw,Store,Layers3,SlidersHorizontal,Info,X,Table2,BookOpen,ShieldCheck} from 'lucide-react';
import type {Group,MasterCatalogView,MasterRow} from '@mca/shared';
import {useMasterCatalog,useMasterData} from '../services/api';
import {careLabels,careTypes} from '../lib/careLabels';
import {Badge,Button,EmptyState,ErrorState,Modal,Skeleton} from '../components/ui';
import '../master-data.css';

// Read-only (R41): rows arrive formatted and masked; search, filters and paging are server query params.
const SIZE=20,NONE='Chưa có dữ liệu',SOURCES=['Minh họa','Đăng ký từ form'];
const tagTone=(use:string)=>use==='Phân nhóm'?'purple':use==='Guardrail'?'red':use==='Cần duyệt'?'orange':use==='Khóa nối'?'blue':use==='Onboarding'||use==='Không sử dụng'?'gray':'green';
const at=(values:Record<string,string>,key:string)=>values[key]??NONE;
const GroupTag=({row}:{row:MasterRow})=><><Badge value={row.group}>{row.band??row.group}</Badge>{row.provisional&&<Badge tone="orange">tạm tính</Badge>}</>;

export default function MasterData(){
 const [params,setParams]=useSearchParams(),tab=params.get('tab')==='catalog'?'catalog':'master';
 const [input,setInput]=useState(''),[q,setQ]=useState(''),[source,setSource]=useState(''),[group,setGroup]=useState<Group|''>(''),[page,setPage]=useState(1);
 const [selected,setSelected]=useState<MasterRow|null>(null),[activeGroup,setActiveGroup]=useState(1);
 const scrollRef=useRef<HTMLDivElement>(null),groupRefs=useRef<Record<number,HTMLTableCellElement|null>>({});
 const catalog=useMasterCatalog(),data=useMasterData({q:q||undefined,source:source||undefined,group:group||undefined,page,size:SIZE});
 useEffect(()=>{const t=setTimeout(()=>{setQ(input);setPage(1);},300);return()=>clearTimeout(t);},[input]);
 function goToGroup(id:number){const box=scrollRef.current,head=groupRefs.current[id];if(!box||!head)return;const fixed=box.querySelector<HTMLElement>('.m4b-frozen-column');box.scrollTo({left:Math.max(0,head.getBoundingClientRect().left-box.getBoundingClientRect().left+box.scrollLeft-(fixed?.offsetWidth??260)),behavior:'smooth'});setActiveGroup(id);}
 function clear(){setInput('');setQ('');setSource('');setGroup('');setPage(1);}
 const cat=catalog.data;
 if(catalog.isPending)return <Skeleton/>;
 if(!cat)return <ErrorState onRetry={()=>void catalog.refetch()}/>;
 const fieldsOf=(id:number)=>cat.fields.filter(f=>f.group===id),total=data.data?.total??0,pages=Math.max(1,Math.ceil(total/SIZE));
 return <div className="m4b-ops-main m4b-master-main">
  <div className="m4b-page-head"><div><div className="m4b-eyebrow">DỮ LIỆU MERCHANT</div><h1>{tab==='master'?'Merchant Master Data':'Danh mục nhóm dữ liệu'}</h1><p>{tab==='master'?`Một merchant một hàng. Toàn bộ ${cat.groups.length} nhóm dữ liệu được hiển thị cùng trong một bảng.`:'Tra cứu tập trung các nhóm dữ liệu, từng trường, nguồn và quy tắc sử dụng.'}</p></div><a className="btn btn-primary" href="/m4b/register"><Plus size={16}/>Đăng ký cửa hàng</a></div>
  <div className="m4b-ops-stats"><div><span><Store size={19}/>Merchant</span><strong>{data.data?total:'—'}</strong><small>Theo bộ lọc hiện tại · một hàng mỗi MID</small></div><div><span><Layers3 size={19}/>Nhóm dữ liệu</span><strong>{cat.groups.length}</strong><small>Cùng một hàng master data</small></div><div><span><SlidersHorizontal size={19}/>Trường dữ liệu</span><strong>{cat.fields.length}</strong><small>Đầy đủ thông tin và tín hiệu</small></div></div>
  <div className="m4b-ops-tabs"><div role="tablist" aria-label="Dữ liệu merchant">{([['master','Merchant Master Data',Table2],['catalog','Danh mục nhóm dữ liệu',BookOpen]] as const).map(([key,title,Icon])=><button key={key} role="tab" aria-selected={tab===key} className={tab===key?'active':''} onClick={()=>setParams({tab:key})}><Icon size={17}/>{title}</button>)}</div></div>
  {tab==='catalog'?<div className="m4b-catalog">
   <div className="m4b-catalog-toolbar"><div><h2>{cat.groups.length} nhóm · {cat.fields.length} trường dữ liệu</h2><p>Định nghĩa dữ liệu, nguồn phụ thuộc và mục đích sử dụng.</p></div></div>
   <div className="m4b-catalog-layout"><nav className="m4b-catalog-index" aria-label="Danh mục nhóm dữ liệu">{cat.groups.map(g=><a key={g.id} href={'#catalog-group-'+g.id}><span>{g.id}</span>{g.short}<small>{fieldsOf(g.id).length}</small></a>)}</nav>
    <div className="m4b-catalog-sections">{cat.groups.map(g=><section key={g.id} id={'catalog-group-'+g.id} className="m4b-catalog-group"><header><span className="m4b-section-icon">{g.id}</span><div><h2>{g.name}</h2><p>{g.description}</p></div><Badge tone="gray">{fieldsOf(g.id).length} trường</Badge></header>
     <div className="m4b-table-scroll"><table aria-label={'Danh mục nhóm '+g.id}><thead><tr><th>Trường dữ liệu</th><th>Nguồn / hệ thống</th><th>Mục đích sử dụng</th><th>Quy tắc & giới hạn</th></tr></thead><tbody>{fieldsOf(g.id).map(f=><tr key={f.key}><td><strong>{f.label}</strong>{f.unit&&<small>{f.unit}</small>}</td><td>{f.source}</td><td><Badge tone={tagTone(f.use)}>{f.use}</Badge></td><td>{f.rule}</td></tr>)}</tbody></table></div></section>)}</div></div>
  </div>:<>
   <section className="m4b-dataset m4b-master-dataset"><div className="m4b-data-toolbar"><label className="m4b-search"><Search size={18}/><input aria-label="Tìm merchant" placeholder="Tên cửa hàng, MID, chủ ví, quận / huyện…" value={input} maxLength={100} onChange={e=>setInput(e.target.value)}/>{input&&<button aria-label="Xóa tìm kiếm" onClick={()=>setInput('')}><X size={15}/></button>}</label>
    <select aria-label="Lọc nhóm chăm sóc" value={group} onChange={e=>{setGroup(e.target.value as Group|'');setPage(1);}}><option value="">Tất cả nhóm</option>{careTypes.map(g=><option key={g} value={g}>{g} · {careLabels[g]}</option>)}</select>
    <select aria-label="Lọc nguồn" value={source} onChange={e=>{setSource(e.target.value);setPage(1);}}><option value="">Tất cả nguồn</option>{SOURCES.map(s=><option key={s}>{s}</option>)}</select>
    <button className="m4b-icon" onClick={()=>void data.refetch()} disabled={data.isFetching} aria-label="Đồng bộ dữ liệu"><RefreshCw size={17}/></button></div>
    <div className="m4b-master-context"><span><Badge tone="purple">1 hàng / merchant</Badge>{total} merchant · {cat.fields.length} trường · {cat.groups.length} nhóm</span><span>Cuộn ngang để xem toàn bộ trường</span></div>
    <div className="m4b-group-jumps"><span>Cuộn đến nhóm</span><nav aria-label="Cuộn ngang đến nhóm dữ liệu">{cat.groups.map(g=><button key={g.id} aria-label={'Đến nhóm '+g.id+': '+g.name} className={activeGroup===g.id?'active':''} onClick={()=>goToGroup(g.id)}>{g.id}. {g.short}</button>)}</nav></div>
    {data.isPending?<Skeleton/>:!data.data?<ErrorState onRetry={()=>void data.refetch()}/>:data.data.items.length?<>
     <div className="m4b-table-scroll m4b-master-scroll" ref={scrollRef}><table className="m4b-record-table m4b-master-table" aria-label="Merchant Master Data"><thead>
      <tr className="m4b-master-group-row"><th rowSpan={2} className="m4b-frozen-column">Merchant / MID<small>Định danh duy nhất của mỗi hàng</small></th>{cat.groups.map(g=><th key={g.id} colSpan={fieldsOf(g.id).length} ref={el=>{groupRefs.current[g.id]=el;}} className="m4b-master-group"><div><span>NHÓM {g.id}</span>{g.name}<small>{fieldsOf(g.id).length} trường</small></div></th>)}<th rowSpan={2}>Nguồn hồ sơ</th><th rowSpan={2}>Hồ sơ chi tiết</th></tr>
      <tr className="m4b-master-field-row">{cat.fields.map(f=><th key={f.key} title={f.rule}><div>{f.label}<Info size={12}/></div><small>{f.unit||f.use}</small></th>)}</tr>
     </thead><tbody>{data.data.items.map(r=><tr key={r.id} data-mid={r.id}>
      <td className="m4b-frozen-column"><button className="m4b-merchant-cell" onClick={()=>setSelected(r)}><span className="m4b-table-avatar"><Store size={18}/></span><span><strong>{r.storeName}</strong><code>{r.id}</code><small><GroupTag row={r}/></small></span></button></td>
      {cat.fields.map(f=><td key={f.key} className={at(r.values,f.key)===NONE?'m4b-missing':''}>{at(r.values,f.key)}</td>)}
      <td>{r.source?<Badge tone={r.source==='Minh họa'?'gray':'green'}>{r.source}</Badge>:NONE}</td>
      <td><button className="m4b-outline" aria-label={'Xem '+r.storeName} onClick={()=>setSelected(r)}>Xem hồ sơ</button></td></tr>)}</tbody></table></div>
     <div className="m4b-table-footer"><span>Hiển thị {(page-1)*SIZE+1}–{(page-1)*SIZE+data.data.items.length} / {total} merchant</span><div><button disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Trước</button><b>{page} / {pages}</b><button disabled={page>=pages} onClick={()=>setPage(p=>p+1)}>Tiếp</button></div></div>
    </>:<EmptyState title="Chưa có merchant phù hợp" text="Thử đổi từ khóa hoặc bộ lọc." action={<Button onClick={clear}>Xóa bộ lọc</Button>}/>}
   </section>
   <div className="m4b-ops-notes"><div><Info size={17}/><p><strong>Giữ cùng một hàng theo MID.</strong> Merchant có nhiều cửa hàng được ghi rõ mã cửa hàng trong từng ô dữ liệu. Các giá trị chưa quan sát hiển thị “{NONE}”.</p></div><div><ShieldCheck size={17}/><p><strong>Tra cứu định nghĩa.</strong> Tab Danh mục nhóm dữ liệu tập trung đủ {cat.groups.length} nhóm, các trường, nguồn và quy tắc sử dụng.</p></div></div>
  </>}
  {selected&&<MerchantDrawer row={selected} catalog={cat} initialGroup={activeGroup} onClose={()=>setSelected(null)}/>}
 </div>;
}

function MerchantDrawer({row,catalog,initialGroup,onClose}:{row:MasterRow;catalog:MasterCatalogView;initialGroup:number;onClose:()=>void}){
 const [groupId,setGroupId]=useState(initialGroup),[code,setCode]=useState(row.stores[0]?.code??'');
 const group=catalog.groups.find(g=>g.id===groupId)??catalog.groups[0],values=row.stores.find(s=>s.code===code)?.values??row.values;
 return <Modal open drawer onClose={onClose} title={row.storeName} description={row.id}><div className="m4b-drawer-body">
  <div className="m4b-drawer-meta">{row.source&&<Badge tone={row.source==='Minh họa'?'gray':'green'}>{row.source}</Badge>}<GroupTag row={row}/><Badge tone="gray">{row.stores.length} cửa hàng</Badge></div>
  <div className="m4b-drawer-selects"><label>Nhóm dữ liệu<select aria-label="Nhóm trong hồ sơ" value={group.id} onChange={e=>setGroupId(Number(e.target.value))}>{catalog.groups.map(g=><option value={g.id} key={g.id}>{g.id}. {g.name}</option>)}</select></label>
   {row.stores.length>0&&<label>Cửa hàng<select aria-label="Cửa hàng trong hồ sơ" value={code} onChange={e=>setCode(e.target.value)}>{row.stores.map(s=><option key={s.code} value={s.code}>{s.code} · {at(s.values,'storeName')}</option>)}</select></label>}</div>
  <div className="m4b-drawer-content"><h3>{group.name}</h3><p>{group.description}</p>{catalog.fields.filter(f=>f.group===group.id).map(f=><div className="m4b-detail-field" key={f.key}><div><strong>{f.label}</strong><Badge tone={tagTone(f.use)}>{f.use}</Badge></div><div className={at(values,f.key)===NONE?'m4b-missing':''}>{at(values,f.key)}</div><p>{f.rule}</p><small>{f.source} · {f.unit||'Theo hồ sơ'} · {f.scope==='merchant'?'Cấp MID':'Cấp cửa hàng'}</small></div>)}</div>
 </div></Modal>;
}
