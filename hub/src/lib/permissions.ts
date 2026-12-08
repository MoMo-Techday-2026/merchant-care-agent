import type {Role} from '../types/domain';
export type Module='dashboard'|'insights'|'merchants'|'master-data'|'orchestrator'|'ai-calls'|'incidents'|'telesale'|'field'|'action-requests'|'comms'|'analytics'|'settings';
type Access='E'|'V'|'-';
// Ops team combines the former operations and incident responsibilities.
const matrix:Record<Module,Record<Role,Access>>={
 insights:{OPS_TEAM:'E',TELESALE:'-',FIELD_SALE:'-',ADMIN:'V'},
 dashboard:{OPS_TEAM:'E',TELESALE:'-',FIELD_SALE:'-',ADMIN:'V'},
 merchants:{OPS_TEAM:'E',TELESALE:'V',FIELD_SALE:'V',ADMIN:'V'},
 'master-data':{OPS_TEAM:'V',TELESALE:'-',FIELD_SALE:'-',ADMIN:'V'},
 orchestrator:{OPS_TEAM:'E',TELESALE:'-',FIELD_SALE:'-',ADMIN:'E'},
 'ai-calls':{OPS_TEAM:'E',TELESALE:'V',FIELD_SALE:'-',ADMIN:'E'},
 incidents:{OPS_TEAM:'E',TELESALE:'-',FIELD_SALE:'-',ADMIN:'E'},
 telesale:{OPS_TEAM:'V',TELESALE:'E',FIELD_SALE:'-',ADMIN:'V'},
 field:{OPS_TEAM:'V',TELESALE:'-',FIELD_SALE:'E',ADMIN:'V'},
 'action-requests':{OPS_TEAM:'E',TELESALE:'V',FIELD_SALE:'V',ADMIN:'V'},
 comms:{OPS_TEAM:'E',TELESALE:'-',FIELD_SALE:'-',ADMIN:'E'},
 analytics:{OPS_TEAM:'E',TELESALE:'-',FIELD_SALE:'-',ADMIN:'V'},
 settings:{OPS_TEAM:'V',TELESALE:'-',FIELD_SALE:'-',ADMIN:'E'}
};
export const roleList:Role[]=['OPS_TEAM','TELESALE','FIELD_SALE','ADMIN'];
export const defaults:Record<Role,string>={OPS_TEAM:'/orchestrator',TELESALE:'/queues/telesale',FIELD_SALE:'/queues/field',ADMIN:'/orchestrator'}; // Ops, Admin land on Điều phối chăm sóc
export const can=(role:Role,module:Module,action:'view'|'edit'='view')=>{const access=matrix[module]?.[role];return action==='edit'?access==='E':access==='E'||access==='V';};
export const moduleOf=(path:string):Module=>path.startsWith('/queues/')?path.split('/')[2] as Module:path.split('/')[1]==='analytics'?'dashboard':path.split('/')[1]==='noti'?'comms':path.split('/')[1] as Module;
