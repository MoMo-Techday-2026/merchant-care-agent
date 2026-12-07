import {LayoutDashboard,Database,Workflow,Activity,Headphones,MapPin,Settings,Bell} from 'lucide-react';
import {Lightbulb} from 'lucide-react';
import {can,type Module} from './permissions';
import {ArgusIcon} from '../components/ui';
import type {Role} from '../types/domain';
// Sidebar order = array order within each group.
export const navGroups=['Kênh tiếp cận','Tổng quan','Cấu hình'];
// parent: trang nằm dạng tab trong trang khác, không có mục riêng trên menu (menu sáng ở mục cha).
export const navs:{module:Module;path:string;title:string;Icon:React.ElementType;group:string;parent?:Module}[]=[
 {module:'dashboard',path:'/dashboard',title:'Thống kê',Icon:LayoutDashboard,group:'Tổng quan'},
 {module:'insights',path:'/insights',title:'Insight khách hàng',Icon:Lightbulb,group:'Tổng quan',parent:'dashboard'},
 {module:'orchestrator',path:'/orchestrator',title:'Điều phối chăm sóc',Icon:Workflow,group:'Cấu hình',parent:'settings'},
 {module:'ai-calls',path:'/ai-calls',title:'AI Call Center*',Icon:ArgusIcon,group:'Kênh tiếp cận'}, // AI Call Center đứng đầu, rồi Thông báo → CS → Sale/FO
 {module:'comms',path:'/noti',title:'Thông báo',Icon:Bell,group:'Kênh tiếp cận'},
 {module:'telesale',path:'/queues/telesale',title:'CS',Icon:Headphones,group:'Kênh tiếp cận'},
 {module:'field',path:'/queues/field',title:'Sale / FO',Icon:MapPin,group:'Kênh tiếp cận'},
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
/** Một mục menu mở được không. Dữ liệu merchant chứa cả danh sách merchant (tab Thông tin merchant), nên ai xem được merchant cũng mở được trang này. */
export const canNav=(role:Role,module:Module,action:'view'|'edit'='view')=>can(role,module,action)||(module==='master-data'&&can(role,'merchants',action));
