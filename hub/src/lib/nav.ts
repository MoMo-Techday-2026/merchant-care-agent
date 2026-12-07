import {LayoutDashboard,Database,Workflow,Activity,Headphones,MapPin,Settings,Bell} from 'lucide-react';
import {Lightbulb} from 'lucide-react';
import {can,type Module} from './permissions';
import {IrisIcon} from '../components/ui';
import type {Role} from '../types/domain';
// Sidebar order = array order within each group.
export const navGroups=['Tổng quan','Kênh tiếp cận','Cấu hình'];
export const navs:{module:Module;path:string;title:string;Icon:React.ElementType;group:string}[]=[
 {module:'dashboard',path:'/dashboard',title:'Thống kê',Icon:LayoutDashboard,group:'Tổng quan'},
 {module:'insights',path:'/insights',title:'Insight khách hàng',Icon:Lightbulb,group:'Tổng quan'},
 {module:'orchestrator',path:'/orchestrator',title:'Điều phối chăm sóc',Icon:Workflow,group:'Tổng quan'},
 {module:'comms',path:'/noti',title:'Thông báo',Icon:Bell,group:'Kênh tiếp cận'}, // escalation order: Thông báo → AI Call Center → CS → Sale/FO
 {module:'ai-calls',path:'/ai-calls',title:'AI Call Center',Icon:IrisIcon,group:'Kênh tiếp cận'},
 {module:'telesale',path:'/queues/telesale',title:'CS',Icon:Headphones,group:'Kênh tiếp cận'},
 {module:'field',path:'/queues/field',title:'Sale / FO',Icon:MapPin,group:'Kênh tiếp cận'},
 {module:'master-data',path:'/master-data',title:'Dữ liệu merchant',Icon:Database,group:'Cấu hình'},
 {module:'incidents',path:'/incidents',title:'Sự cố',Icon:Activity,group:'Cấu hình'},
 {module:'settings',path:'/settings',title:'Cấu hình chung',Icon:Settings,group:'Cấu hình'},
];
/** Trang đăng nhập: các trang của một vai trò theo thứ tự menu, lấy thẳng từ bảng quyền (thao tác được / chỉ xem). */
export const pagesFor=(role:Role)=>({
 edit:navs.filter(n=>canNav(role,n.module,'edit')).map(n=>n.title),
 view:navs.filter(n=>canNav(role,n.module)&&!canNav(role,n.module,'edit')).map(n=>n.title),
});
/** Một mục menu mở được không. Dữ liệu merchant chứa cả danh sách merchant (tab Thông tin merchant), nên ai xem được merchant cũng mở được trang này. */
export const canNav=(role:Role,module:Module,action:'view'|'edit'='view')=>can(role,module,action)||(module==='master-data'&&can(role,'merchants',action));
