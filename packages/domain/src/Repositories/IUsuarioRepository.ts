import { Usuario } from '../Aggregates/Usuario';
import { UsuarioId } from '../Ids/UsuarioId';
import { TenantId } from '../Ids/TenantId';
import { Repository } from '../Core/Repository';

export interface IUsuarioRepository extends Repository<Usuario> {
  findById(id: UsuarioId): Promise<Usuario | null>;
  findByTenant(tenantId: TenantId): Promise<Usuario[]>;
}
