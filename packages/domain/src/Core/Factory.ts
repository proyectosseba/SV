export interface Factory<T, TProps> {
  create(props: TProps): T;
}
