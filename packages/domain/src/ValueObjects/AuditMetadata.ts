import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';
import { Version } from '../Primitives/Version';
import { TenantId } from '../Ids/TenantId';
import { CorrelationId } from '../Primitives/CorrelationId';
import { UsuarioId } from '../Ids/UsuarioId';

interface AuditMetadataProps {
  createdAt: Date;
  createdBy: UsuarioId | null;
  updatedAt: Date;
  updatedBy: UsuarioId | null;
  version: Version;
  tenantId: TenantId;
  correlationId: CorrelationId;
  sourceSystem: string;
  traceId: string;
}

export class AuditMetadata extends ValueObject<AuditMetadataProps> {
  private constructor(props: AuditMetadataProps) { super(props); }

  get createdAt(): Date { return this.props.createdAt; }
  get createdBy(): UsuarioId | null { return this.props.createdBy; }
  get updatedAt(): Date { return this.props.updatedAt; }
  get updatedBy(): UsuarioId | null { return this.props.updatedBy; }
  get version(): Version { return this.props.version; }
  get tenantId(): TenantId { return this.props.tenantId; }
  get correlationId(): CorrelationId { return this.props.correlationId; }
  get sourceSystem(): string { return this.props.sourceSystem; }
  get traceId(): string { return this.props.traceId; }

  public static create(
    tenantId: TenantId,
    correlationId: CorrelationId,
    createdBy: UsuarioId | null = null,
    sourceSystem: string = 'CORE',
    traceId: string = ''
  ): Result<AuditMetadata> {
    const versionResult = Version.create(1);
    if (versionResult.isFailure) return Result.fail<AuditMetadata>(versionResult.error as string);

    return Result.ok<AuditMetadata>(new AuditMetadata({
      createdAt: new Date(),
      createdBy,
      updatedAt: new Date(),
      updatedBy: createdBy,
      version: versionResult.getValue(),
      tenantId,
      correlationId,
      sourceSystem,
      traceId
    }));
  }

  public update(updatedBy: UsuarioId | null = null): Result<AuditMetadata> {
    const nextVersionResult = this.props.version.increment();
    if (nextVersionResult.isFailure) return Result.fail<AuditMetadata>(nextVersionResult.error as string);

    return Result.ok<AuditMetadata>(new AuditMetadata({
      ...this.props,
      updatedAt: new Date(),
      updatedBy,
      version: nextVersionResult.getValue()
    }));
  }
}
