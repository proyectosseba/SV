import { Tenant } from '../Aggregates/Tenant';
import { TenantId } from '../Ids/TenantId';
import { Repository } from '../Core/Repository';

export interface ITenantRepository extends Repository<Tenant> {
  findById(id: TenantId): Promise<Tenant | null>;
}
