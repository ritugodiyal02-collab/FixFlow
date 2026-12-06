import type { FixFlowDataServices } from '@/src/services/contracts';
import { appConfig } from '@/src/config/env';
import { backendServices } from '@/src/services/backendService';
import { mockServices } from '@/src/services/mock/mockService';

export { apiClient, ApiError } from '@/src/services/apiClient';
export type { FixFlowDataServices } from '@/src/services/contracts';

export const dataServices: FixFlowDataServices =
	appConfig.dataSourceMode === 'backend' ? backendServices : mockServices;
