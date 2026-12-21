import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'
shared_root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\shared\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 1: CORE -----------------
write_file('Core/Entity.ts', r"""
export abstract class Entity<TId> {
  protected readonly _id: TId;
  protected constructor(id: TId) {
    this._id = id;
  }
  get id(): TId { return this._id; }
  public equals(other: Entity<TId>): boolean {
    if (other === null || other === undefined) return false;
    if (this === other) return true;
    return this._id === other._id;
  }
}
""")

write_file('Core/ValueObject.ts', r"""
export abstract class ValueObject<T> {
  public readonly props: T;
  protected constructor(props: T) {
    this.props = Object.freeze(props);
  }
  public equals(other: ValueObject<T>): boolean {
    if (other === null || other === undefined) return false;
    if (other.props === undefined) return false;
    return JSON.stringify(this.props) === JSON.stringify(other.props);
  }
}
""")

write_file('Core/DomainEvent.ts', r"""
export interface DomainEvent {
  readonly occurredOn: Date;
  readonly eventName: string;
}
""")

write_file('Core/AggregateRoot.ts', r"""
import { Entity } from './Entity';
import { DomainEvent } from './DomainEvent';

export abstract class AggregateRoot<TId> extends Entity<TId> {
  private _domainEvents: DomainEvent[] = [];
  get domainEvents(): DomainEvent[] {
    return this._domainEvents;
  }
  protected addDomainEvent(domainEvent: DomainEvent): void {
    this._domainEvents.push(domainEvent);
  }
  public clearEvents(): void {
    this._domainEvents = [];
  }
}
""")

write_file('Core/Specification.ts', r"""
export interface Specification<T> {
  isSatisfiedBy(candidate: T): boolean;
}
""")

write_file('Core/Repository.ts', r"""
export interface Repository<T> {
  save(aggregate: T): Promise<void>;
}
""")

write_file('Core/DomainError.ts', r"""
export abstract class DomainError {
  public readonly message: string;
  public readonly code: string;
  protected constructor(message: string, code: string) {
    this.message = message;
    this.code = code;
  }
}
""")

write_file('Core/Factory.ts', r"""
export interface Factory<T, TProps> {
  create(props: TProps): T;
}
""")

write_file('Core/DomainService.ts', r"""
export interface DomainService {}
""")

# ----------------- FASE 13: ERRORS -----------------
write_file('Errors/DomainErrors.ts', r"""
import { DomainError } from '../Core/DomainError';

export class EmpresaErrors {
  public static readonly EmpresaInvalida = class extends DomainError {
    constructor(msg: string) { super(msg, 'EMPRESA_INVALIDA'); }
  };
}

export class PeriodoErrors {
  public static readonly PeriodoCerrado = class extends DomainError {
    constructor() { super('El periodo contable está cerrado.', 'PERIODO_CERRADO'); }
  };
}

export class UsuarioErrors {
  public static readonly UsuarioNoAutorizado = class extends DomainError {
    constructor() { super('Usuario no autorizado.', 'USUARIO_NO_AUTORIZADO'); }
  };
}

export class TenantErrors {
  public static readonly TenantNoExiste = class extends DomainError {
    constructor() { super('Tenant no existe.', 'TENANT_NO_EXISTE'); }
  };
}
""")

# ----------------- FASE 5: ENUMS -----------------
write_file('Enums/EstadoEmpresa.ts', r"""
export enum EstadoEmpresa {
  ACTIVA = 'ACTIVA',
  INACTIVA = 'INACTIVA',
  SUSPENDIDA = 'SUSPENDIDA'
}
""")

write_file('Enums/EstadoPeriodo.ts', r"""
export enum EstadoPeriodo {
  ABIERTO = 'ABIERTO',
  CERRADO = 'CERRADO',
  BLOQUEADO = 'BLOQUEADO'
}
""")

write_file('Enums/EstadoUsuario.ts', r"""
export enum EstadoUsuario {
  ACTIVO = 'ACTIVO',
  INACTIVO = 'INACTIVO'
}
""")

write_file('Enums/TipoEmpresa.ts', r"""
export enum TipoEmpresa {
  CLIENTE = 'CLIENTE',
  INTERNA = 'INTERNA'
}
""")

write_file('Enums/TipoUsuario.ts', r"""
export enum TipoUsuario {
  ADMINISTRADOR = 'ADMINISTRADOR',
  CONTADOR = 'CONTADOR',
  CLIENTE = 'CLIENTE'
}
""")

write_file('Enums/RolUsuario.ts', r"""
export enum RolUsuario {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  VIEWER = 'VIEWER'
}
""")

write_file('Enums/TipoMoneda.ts', r"""
export enum TipoMoneda {
  CLP = 'CLP',
  USD = 'USD',
  UF = 'UF',
  UTM = 'UTM'
}
""")

print("Part 1 generation script written.")
