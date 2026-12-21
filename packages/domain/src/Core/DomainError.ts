export abstract class DomainError {
  public readonly message: string;
  public readonly code: string;
  protected constructor(message: string, code: string) {
    this.message = message;
    this.code = code;
  }
}
