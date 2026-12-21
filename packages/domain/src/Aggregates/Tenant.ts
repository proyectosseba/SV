import { AggregateRoot } from '../Core/AggregateRoot';
import { TenantId } from '../Ids/TenantId';
import { NombreEmpresa } from '../ValueObjects/NombreEmpresa';
import { TenantCreado } from '../Events/TenantCreado';
import { Result } from '@sv/shared';

interface TenantProps {
  nombre: NombreEmpresa;
  activo: boolean;
}

export class Tenant extends AggregateRoot<TenantId> {
  private _nombre: NombreEmpresa;
  private _activo: boolean;

  private constructor(id: TenantId, props: TenantProps) {
    super(id);
    this._nombre = props.nombre;
    this._activo = props.activo;
  }

  get nombre(): NombreEmpresa { return this._nombre; }
  get activo(): boolean { return this._activo; }

  public static create(id: TenantId, nombre: NombreEmpresa): Result<Tenant> {
    const tenant = new Tenant(id, { nombre, activo: true });
    tenant.addDomainEvent(new TenantCreado(id, nombre.value));
    return Result.ok<Tenant>(tenant);
  }
  
  public desactivar(): void {
    this._activo = false;
  }
}
