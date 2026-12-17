export interface SourceExportArgs {
  /** The dump file, gzipped when its name ends in `.gz` */
  file?: string;
  /** Tables and `table.column`s to export without their rules */
  keep: string[];
}
