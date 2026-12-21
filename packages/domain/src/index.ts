// --- DOMINIO CONGELADO --- //

// Core
export * from './Core/Entity';
export * from './Core/AggregateRoot';
export * from './Core/ValueObject';
export * from './Core/DomainEvent';
export * from './Core/DomainError';
export * from './Core/Repository';
export * from './Core/Specification';
export * from './Core/DomainService';
export * from './Core/Factory';

// Primitives
export * from './Primitives/DomainId';
export * from './Primitives/AuditId';
export * from './Primitives/CorrelationId';
export * from './Primitives/FechaContable';
export * from './Primitives/Percentage';
export * from './Primitives/Version';

// IDs
export * from './Ids/TenantId';
export * from './Ids/EmpresaId';
export * from './Ids/PeriodoId';
export * from './Ids/UsuarioId';
export * from './Ids/PlanCuentaId';
export * from './Ids/CuentaId';
export * from './Ids/AsientoId';
export * from './Ids/ComprobanteId';
export * from './Ids/MovimientoId';
export * from './Ids/CentroCostoId';
export * from './Ids/CentroUtilidadId';

// Entities
export * from './Entities/PlanVersion';
export * from './Entities/MovimientoContable';

// Aggregates
export * from './Aggregates/Tenant';
export * from './Aggregates/Empresa';
export * from './Aggregates/PeriodoContable';
export * from './Aggregates/AccountingPeriod';
export * from './Aggregates/Usuario';
export * from './Aggregates/PlanDeCuentas';
export * from './Aggregates/CuentaContable';
export * from './Aggregates/AsientoContable';
export * from './Aggregates/ComprobanteContable';
export * from './Aggregates/Currency';

// ValueObjects
export * from './ValueObjects/AuditMetadata';
export * from './ValueObjects/CodigoCuenta';
export * from './ValueObjects/NumeroAsiento';
export * from './ValueObjects/Glosa';
export * from './ValueObjects/Debe';
export * from './ValueObjects/Haber';
export * from './ValueObjects/Saldo';
export * from './ValueObjects/CurrencyCode';
export * from './ValueObjects/PeriodoFiscal';
export * from './ValueObjects/EjercicioContable';
export * from './ValueObjects/TipoCambio';
export * from './ValueObjects/Correlativo';
export * from './ValueObjects/Secuencia';
export * from './ValueObjects/RUT';
export * from './ValueObjects/Email';
export * from './ValueObjects/NombreEmpresa';
export * from './ValueObjects/NombrePersona';

// Enums
export * from './Enums/AccountingStandard';
export * from './Enums/ClasificacionCuenta';
export * from './Enums/TipoCuenta';
export * from './Enums/NaturalezaCuenta';
export * from './Enums/EstadoCuenta';
export * from './Enums/OrigenMovimiento';
export * from './Enums/TipoSaldo';
export * from './Enums/TipoDocumentoContable';
export * from './Enums/TipoAsiento';
export * from './Enums/BalanceSide';
export * from './Enums/NormalBalance';
export * from './Enums/PeriodoEstado';
export * from './Enums/PlanVersionEstado';
export * from './Enums/MovimientoEstado';
export * from './Enums/EstadoEmpresa';
export * from './Enums/EstadoPeriodo';
export * from './Enums/EstadoUsuario';
export * from './Enums/TipoEmpresa';
export * from './Enums/TipoUsuario';
export * from './Enums/RolUsuario';
export * from './Enums/TipoMoneda';

// Events
export * from './Events/BusinessEvent';
export * from './Events/KernelEvents';
export * from './Events/CuentaActivada';
export * from './Events/CuentaCreada';
export * from './Events/CuentaDesactivada';
export * from './Events/EmpresaActualizada';
export * from './Events/EmpresaCreada';
export * from './Events/MovimientoContableCreado';
export * from './Events/PeriodoAbierto';
export * from './Events/PeriodoCerrado';
export * from './Events/PeriodoContableBloqueado';
export * from './Events/PeriodoContableReabierto';
export * from './Events/PlanCreado';
export * from './Events/PlanVersionCreada';
export * from './Events/TenantCreado';
export * from './Events/UsuarioCreado';
export * from './Events/UsuarioDeshabilitado';

// Repositories
export * from './Repositories/IAsientoRepository';
export * from './Repositories/IBalanceRepository';
export * from './Repositories/IComprobanteRepository';
export * from './Repositories/ICuentaContableRepository';
export * from './Repositories/IEmpresaRepository';
export * from './Repositories/IJournalRepository';
export * from './Repositories/ILedgerRepository';
export * from './Repositories/IMovimientoRepository';
export * from './Repositories/IPeriodoRepository';
export * from './Repositories/IPlanDeCuentasRepository';
export * from './Repositories/ITenantRepository';
export * from './Repositories/IUsuarioRepository';

// Specifications
export * from './Specifications/CuentaActivaSpecification';
export * from './Specifications/CuentaConciliableSpecification';
export * from './Specifications/CuentaEsImputableSpecification';
export * from './Specifications/CuentaPuedeRecibirMovimientoSpecification';
export * from './Specifications/CuentaResultadoSpecification';
export * from './Specifications/CuentaTemporalSpecification';
export * from './Specifications/EmpresaActivaSpecification';
export * from './Specifications/PeriodoAbiertoSpecification';
export * from './Specifications/PeriodoDisponibleSpecification';
export * from './Specifications/TenantActivoSpecification';
export * from './Specifications/UsuarioActivoSpecification';

// Policies
export * from './Policies/BalancePolicy';
export * from './Policies/CuentaPolicy';
export * from './Policies/JerarquiaPolicy';
export * from './Policies/JournalPolicy';
export * from './Policies/LedgerPolicy';
export * from './Policies/PeriodoPolicy';
export * from './Policies/PlanCuentaPolicy';
export * from './Policies/PostingPolicy';
export * from './Policies/VersionPolicy';

// Factories
export * from './Factories/AccountingPeriodFactory';
export * from './Factories/AsientoFactory';
export * from './Factories/ComprobanteFactory';
export * from './Factories/CuentaFactory';
export * from './Factories/MovimientoFactory';
export * from './Factories/PlanCuentaFactory';
export * from './Factories/PlanVersionFactory';
export * from './Factories/PostingContextFactory';
export * from './Factories/TenantFactory';

// Errors
export * from './Errors/DomainErrors';

// CQRS
export * from './CQRS/ICommand';
export * from './CQRS/IQuery';
export * from './CQRS/AccountingCommands';

// Kernel Contracts
export * from './KernelContracts/IAccountingKernel';
