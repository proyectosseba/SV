import { AggregateRoot } from '../Core/AggregateRoot';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';
import { RUT } from '../ValueObjects/RUT';
import { NombreEmpresa } from '../ValueObjects/NombreEmpresa';
import { EstadoEmpresa } from '../Enums/EstadoEmpresa';
import { EmpresaCreada } from '../Events/EmpresaCreada';
import { EmpresaActualizada } from '../Events/EmpresaActualizada';
import { Result } from '@sv/shared';

interface EmpresaProps {
  tenantId: TenantId;
  rut: RUT;
  razonSocial: NombreEmpresa;
  estado: EstadoEmpresa;
}

export class Empresa extends AggregateRoot<EmpresaId> {
  private _tenantId: TenantId;
  private _rut: RUT;
  private _razonSocial: NombreEmpresa;
  private _estado: EstadoEmpresa;

  private constructor(id: EmpresaId, props: EmpresaProps) {
    super(id);
    this._tenantId = props.tenantId;
    this._rut = props.rut;
    this._razonSocial = props.razonSocial;
    this._estado = props.estado;
  }

  get tenantId(): TenantId { return this._tenantId; }
  get rut(): RUT { return this._rut; }
  get razonSocial(): NombreEmpresa { return this._razonSocial; }
  get estado(): EstadoEmpresa { return this._estado; }

  public static create(id: EmpresaId, tenantId: TenantId, rut: RUT, razonSocial: NombreEmpresa): Result<Empresa> {
    const empresa = new Empresa(id, { tenantId, rut, razonSocial, estado: EstadoEmpresa.ACTIVA });
    empresa.addDomainEvent(new EmpresaCreada(id, tenantId));
    return Result.ok<Empresa>(empresa);
  }

  public suspender(): Result<void> {
    this._estado = EstadoEmpresa.SUSPENDIDA;
    this.addDomainEvent(new EmpresaActualizada(this._id));
    return Result.ok<void>();
  }
}
