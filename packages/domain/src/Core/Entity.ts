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
