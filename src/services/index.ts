import type { FixFlowDataServices } from '@/src/services/contracts';
import { mockServices } from '@/src/services/mock/mockService';

export { apiClient, ApiError } from '@/src/services/apiClient';
export type { FixFlowDataServices } from '@/src/services/contracts';

/**
 * Active frontend data service registry.
 * Phase 1 uses the separated mock service layer.
 * In Phase 2+, replace `mockServices` with an HTTP implementation backed by `apiClient`
 * communicating with the Python + FastAPI backend.
 */
export const dataServices: FixFlowDataServices = mockServices;
