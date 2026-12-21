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
