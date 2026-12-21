import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 2: PRIMITIVES -----------------
write_file('Primitives/AuditId.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface AuditIdProps { value: string; }

export class AuditId extends ValueObject<AuditIdProps> {
  private constructor(props: AuditIdProps) { super(props); }
  get value(): string { return this.props.value; }
  public static create(value: string): Result<AuditId> {
    if (!value) return Result.fail<AuditId>('AuditId cannot be empty');
    return Result.ok<AuditId>(new AuditId({ value }));
  }
}
""")

write_file('Primitives/CorrelationId.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result, UUID as SharedUUID } from '@sv/shared';

interface CorrelationIdProps { value: string; }

export class CorrelationId extends ValueObject<CorrelationIdProps> {
  private constructor(props: CorrelationIdProps) { super(props); }
  get value(): string { return this.props.value; }
  public static create(value?: string): Result<CorrelationId> {
    const id = value || SharedUUID.create().getValue();
    return Result.ok<CorrelationId>(new CorrelationId({ value: id }));
  }
}
""")

write_file('Primitives/FechaContable.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface FechaContableProps { value: Date; }

export class FechaContable extends ValueObject<FechaContableProps> {
  private constructor(props: FechaContableProps) { super(props); }
  get value(): Date { return this.props.value; }
  public static create(value: Date): Result<FechaContable> {
    if (isNaN(value.getTime())) return Result.fail<FechaContable>('Invalid date');
    return Result.ok<FechaContable>(new FechaContable({ value }));
  }
}
""")

write_file('Primitives/Percentage.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface PercentageProps { value: number; }

export class Percentage extends ValueObject<PercentageProps> {
  private constructor(props: PercentageProps) { super(props); }
  get value(): number { return this.props.value; }
  public static create(value: number): Result<Percentage> {
    if (value < 0 || value > 100) return Result.fail<Percentage>('Percentage must be between 0 and 100');
    return Result.ok<Percentage>(new Percentage({ value }));
  }
}
""")

# ----------------- FASE 3: IDs -----------------
write_file('Primitives/DomainId.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result, UUID as SharedUUID } from '@sv/shared';

export interface DomainIdProps { value: string; }

export abstract class DomainId extends ValueObject<DomainIdProps> {
  protected constructor(props: DomainIdProps) { super(props); }
  get value(): string { return this.props.value; }
}
""")

ids = ['TenantId', 'EmpresaId', 'UsuarioId', 'PeriodoId', 'CuentaId', 'AsientoId', 'MovimientoId', 'FacturaId', 'ProveedorId', 'ClienteId', 'CentroCostoId', 'ComprobanteId', 'LibroId', 'DocumentoId', 'EventoId']

for id_name in ids:
    write_file(f'Ids/{id_name}.ts', f"""
import {{ DomainId }} from '../Primitives/DomainId';
import {{ Result, UUID as SharedUUID }} from '@sv/shared';

export class {id_name} extends DomainId {{
  private constructor(value: string) {{ super({{ value }}); }}
  public static create(value?: string): Result<{id_name}> {{
    if (value) {{
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<{id_name}>('Invalid UUID for {id_name}');
      return Result.ok<{id_name}>(new {id_name}(value));
    }}
    return Result.ok<{id_name}>(new {id_name}(SharedUUID.create().getValue()));
  }}
}}
""")

# ----------------- FASE 8: REPOSITORIES -----------------
write_file('Repositories/ITenantRepository.ts', r"""
import { Tenant } from '../Aggregates/Tenant';
import { TenantId } from '../Ids/TenantId';
import { Repository } from '../Core/Repository';

export interface ITenantRepository extends Repository<Tenant> {
  findById(id: TenantId): Promise<Tenant | null>;
}
""")

write_file('Repositories/IEmpresaRepository.ts', r"""
import { Empresa } from '../Aggregates/Empresa';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';
import { Repository } from '../Core/Repository';

export interface IEmpresaRepository extends Repository<Empresa> {
  findById(id: EmpresaId): Promise<Empresa | null>;
  findByTenant(tenantId: TenantId): Promise<Empresa[]>;
}
""")

write_file('Repositories/IUsuarioRepository.ts', r"""
import { Usuario } from '../Aggregates/Usuario';
import { UsuarioId } from '../Ids/UsuarioId';
import { TenantId } from '../Ids/TenantId';
import { Repository } from '../Core/Repository';

export interface IUsuarioRepository extends Repository<Usuario> {
  findById(id: UsuarioId): Promise<Usuario | null>;
  findByTenant(tenantId: TenantId): Promise<Usuario[]>;
}
""")

write_file('Repositories/IPeriodoRepository.ts', r"""
import { PeriodoContable } from '../Aggregates/PeriodoContable';
import { PeriodoId } from '../Ids/PeriodoId';
import { EmpresaId } from '../Ids/EmpresaId';
import { Repository } from '../Core/Repository';

export interface IPeriodoRepository extends Repository<PeriodoContable> {
  findById(id: PeriodoId): Promise<PeriodoContable | null>;
  findByEmpresa(empresaId: EmpresaId): Promise<PeriodoContable[]>;
}
""")

write_file('Repositories/IPlanCuentaRepository.ts', r"""
import { CuentaId } from '../Ids/CuentaId';
import { EmpresaId } from '../Ids/EmpresaId';
import { Repository } from '../Core/Repository';
// Assuming PlanCuenta aggregate will be built later.
export interface IPlanCuentaRepository extends Repository<any> {
  findById(id: CuentaId): Promise<any | null>;
  findByEmpresa(empresaId: EmpresaId): Promise<any[]>;
}
""")

# ----------------- FASE 9: DOMAIN EVENTS -----------------
write_file('Events/BusinessEvent.ts', r"""
import { DomainEvent } from '../Core/DomainEvent';

export abstract class BusinessEvent implements DomainEvent {
  public readonly occurredOn: Date;
  public readonly eventName: string;
  protected constructor(eventName: string) {
    this.occurredOn = new Date();
    this.eventName = eventName;
  }
}
""")

write_file('Events/TenantCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { TenantId } from '../Ids/TenantId';

export class TenantCreado extends BusinessEvent {
  constructor(public readonly tenantId: TenantId, public readonly nombre: string) {
    super('TenantCreado');
  }
}
""")

write_file('Events/EmpresaCreada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';

export class EmpresaCreada extends BusinessEvent {
  constructor(public readonly empresaId: EmpresaId, public readonly tenantId: TenantId) {
    super('EmpresaCreada');
  }
}
""")

write_file('Events/EmpresaActualizada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { EmpresaId } from '../Ids/EmpresaId';

export class EmpresaActualizada extends BusinessEvent {
  constructor(public readonly empresaId: EmpresaId) {
    super('EmpresaActualizada');
  }
}
""")

write_file('Events/PeriodoAbierto.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

export class PeriodoAbierto extends BusinessEvent {
  constructor(public readonly periodoId: PeriodoId) {
    super('PeriodoAbierto');
  }
}
""")

write_file('Events/PeriodoCerrado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

export class PeriodoCerrado extends BusinessEvent {
  constructor(public readonly periodoId: PeriodoId) {
    super('PeriodoCerrado');
  }
}
""")

write_file('Events/UsuarioCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { UsuarioId } from '../Ids/UsuarioId';
import { TenantId } from '../Ids/TenantId';

export class UsuarioCreado extends BusinessEvent {
  constructor(public readonly usuarioId: UsuarioId, public readonly tenantId: TenantId) {
    super('UsuarioCreado');
  }
}
""")

write_file('Events/UsuarioDeshabilitado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { UsuarioId } from '../Ids/UsuarioId';

export class UsuarioDeshabilitado extends BusinessEvent {
  constructor(public readonly usuarioId: UsuarioId) {
    super('UsuarioDeshabilitado');
  }
}
""")

# ----------------- FASE 10: SPECIFICATIONS -----------------
write_file('Specifications/TenantActivoSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { Tenant } from '../Aggregates/Tenant';
import { EstadoEmpresa } from '../Enums/EstadoEmpresa';

export class TenantActivoSpecification implements Specification<Tenant> {
  isSatisfiedBy(candidate: Tenant): boolean {
    return candidate.activo;
  }
}
""")

write_file('Specifications/EmpresaActivaSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { Empresa } from '../Aggregates/Empresa';
import { EstadoEmpresa } from '../Enums/EstadoEmpresa';

export class EmpresaActivaSpecification implements Specification<Empresa> {
  isSatisfiedBy(candidate: Empresa): boolean {
    return candidate.estado === EstadoEmpresa.ACTIVA;
  }
}
""")

write_file('Specifications/PeriodoAbiertoSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { PeriodoContable } from '../Aggregates/PeriodoContable';
import { EstadoPeriodo } from '../Enums/EstadoPeriodo';

export class PeriodoAbiertoSpecification implements Specification<PeriodoContable> {
  isSatisfiedBy(candidate: PeriodoContable): boolean {
    return candidate.estado === EstadoPeriodo.ABIERTO;
  }
}
""")

write_file('Specifications/UsuarioActivoSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { Usuario } from '../Aggregates/Usuario';
import { EstadoUsuario } from '../Enums/EstadoUsuario';

export class UsuarioActivoSpecification implements Specification<Usuario> {
  isSatisfiedBy(candidate: Usuario): boolean {
    return candidate.estado === EstadoUsuario.ACTIVO;
  }
}
""")

print("Part 2 generation script written.")
