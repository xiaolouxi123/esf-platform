# MySQL 在线 DDL 官方出处截图（发 3）

取证时间：2026-12-09。取证方式：**浏览器渲染官方页面后逐字读表格与段落**。

为什么不用纯文本抽取：`dev.mysql.com` 的 Online DDL Operations 页面在纯文本抽取下
只取到约 13.9 KB，**表格内容被抽取器整体丢掉**、正文被截断在 Index Operations 之前，
所以拿不到 Table 17.16。Oracle 官方镜像（docs.oracle.com）与 8.4 / 9.x 版本同样如此。
改用浏览器渲染后表格与段落都能读到。

## 截图与对应章节

| 文件 | 页面 | 章节 | 截到的内容 |
|---|---|---|---|
| `mysql-17.12.1-table-17.16-index-operations.png` | https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-operations.html | §17.12.1 Index Operations，**Table 17.16 Online DDL Support for Index Operations** | 整张表六行；表头 Operation / Instant / In Place / Rebuilds Table / **Permits Concurrent DML** / Only Modifies Metadata；第一行 `Creating or adding a secondary index | No | Yes | No | Yes | No` |
| `mysql-17.12.1-concurrent-dml-note.png` | 同上 | §17.12.1 Syntax and Usage Notes | 散文句 "The table remains available for read and write operations while the index is being created." |
| `mysql-15.1.9-lock-clause.png` | https://dev.mysql.com/doc/refman/8.0/en/alter-table.html | §15.1.9 ALTER TABLE Statement，"The parameters for the LOCK clause are:" | `LOCK = NONE` / `LOCK = SHARED` / `LOCK = EXCLUSIVE` 三条原文（`LOCK = DEFAULT` 的正文在上一屏，只露出末尾一句）；其中 `LOCK = NONE` → "If supported, permit concurrent reads and writes. **Otherwise, an error occurs.**" |

## 结论对应的原文

- **加唯一索引允许并发 DML**（§17.12.1 Table 17.16 第一行）：
  `Creating or adding a secondary index | No | Yes | No | Yes | No`
  → In Place=**Yes**、Permits Concurrent DML=**Yes**。唯一索引属于 secondary index。
  同节散文句佐证：建索引期间表仍可读写。

- **LOCK=NONE 不被支持时是报错，不是静默降级**（§15.1.9 LOCK 子句）：
  `LOCK = NONE` → "If supported, permit concurrent reads and writes. Otherwise, an error occurs."
  对照 `LOCK = DEFAULT` → "...Permit concurrent reads and writes if supported. If not, permit
  concurrent reads if supported. If not, enforce exclusive access."（DEFAULT 才是会降级的那一个，
  NONE 不会）。

- **为什么必须先查重**（§17.12.8 Online DDL Limitations）：
  "...it is possible to encounter a duplicate key entry error (ERROR 1062 (23000): Duplicate entry),
  even if the duplicate entry is only temporary and would be reverted by a later entry in the
  online log."
  https://dev.mysql.com/doc/refman/8.0/en/innodb-online-ddl-limitations.html

## 复核办法

在浏览器里打开上面两个 URL，核对：

1. §17.12.1 → 小节 "Index Operations" → 表格标题 "Table 17.16 Online DDL Support for Index Operations"；
2. §15.1.9 → 搜索 "LOCK = NONE"，看 "The parameters for the LOCK clause are:" 下面四条。

生产是 MySQL 8.0.29、本地是 8.0.40；上述结论覆盖整个 8.0 系列。
上线前仍按 [[migration]] 的小节在生产同版本手工执行一次带子句的 ALTER 验证。
