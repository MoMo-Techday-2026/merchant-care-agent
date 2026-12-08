import {LayoutDashboard,Database,Workflow,Activity,Headphones,MapPin,Settings,Bell} from 'lucide-react';
import {ArgusIcon} from '../components/ui';
import {Lightbulb} from 'lucide-react';
import {can,type Module} from './permissions';
import {TERMS} from './terms';
import type {Role} from '../types/domain';
// Sidebar order = array order within each group.
export const navGroups=['Tổng quan','Kênh chăm sóc','Cấu hình']; // Tổng quan (trang dùng nhiều nhất) đứng đầu
// parent: trang nằm dạng tab trong trang khác, không có mục riêng trên menu (menu sáng ở mục cha).
// link: mục menu mở trang khác với path (Thống kê mở tab đầu là Điều phối chăm sóc; path /dashboard vẫn sáng mục này).
export const navs:{module:Module;path:string;title:string;Icon:React.ElementType;group:string;parent?:Module;link?:string}[]=[
 {module:'dashboard',path:'/dashboard',title:'Thống kê',Icon:LayoutDashboard,group:'Tổng quan',link:'/orchestrator'},
 {module:'orchestrator',path:'/orchestrator',title:TERMS.orchestrator,Icon:Workflow,group:'Tổng quan',parent:'dashboard'}, // tab đầu của Thống kê, trang mở ra khi vào web (permissions.defaults)
 {module:'insights',path:'/insights',title:'Insight khách hàng',Icon:Lightbulb,group:'Tổng quan',parent:'dashboard'},
 {module:'ai-calls',path:'/ai-calls',title:TERMS.aiCallNav,Icon:ArgusIcon,group:'Kênh chăm sóc'}, // AI Call Center đứng đầu, rồi Thông báo → CS → Sale/FO
 {module:'comms',path:'/noti',title:TERMS.noti,Icon:Bell,group:'Kênh chăm sóc'},
 {module:'telesale',path:'/queues/telesale',title:TERMS.telesaleNav,Icon:Headphones,group:'Kênh chăm sóc'},
 {module:'field',path:'/queues/field',title:TERMS.fieldNav,Icon:MapPin,group:'Kênh chăm sóc'},
 {module:'master-data',path:'/master-data',title:'Dữ liệu merchant',Icon:Database,group:'Cấu hình'},
 {module:'incidents',path:'/incidents',title:'Sự cố',Icon:Activity,group:'Cấu hình'},
 {module:'settings',path:'/settings',title:'Cấu hình chung',Icon:Settings,group:'Cấu hình'},
];
/** Mục trên menu (không gồm trang con dạng tab) và đường dẫn các trang con của từng mục để menu sáng đúng chỗ. */
export const sidebarNavs=navs.filter(n=>!n.parent);
export const childPaths=(module:Module)=>navs.filter(n=>n.parent===module).map(n=>n.path);
/** Trang đăng nhập: các trang của một vai trò theo thứ tự menu, lấy thẳng từ bảng quyền (thao tác được / chỉ xem). */
export const pagesFor=(role:Role)=>({
 edit:navs.filter(n=>canNav(role,n.module,'edit')).map(n=>n.title),
 view:navs.filter(n=>canNav(role,n.module)&&!canNav(role,n.module,'edit')).map(n=>n.title),
});
/** Một mục menu mở được không. Dữ liệu merchant chứa cả danh sách merchant (tab Mức khẩn), nên ai xem được merchant cũng mở được trang này. */
export const canNav=(role:Role,module:Module,action:'view'|'edit'='view')=>can(role,module,action)||(module==='master-data'&&can(role,'merchants',action));
