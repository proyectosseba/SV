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
