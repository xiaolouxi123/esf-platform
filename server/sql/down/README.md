# 迁移可逆约定（C2 确立，A/B/C 三批共用）

本目录是**回滚脚本**的存放处。每个上行迁移（`server/sql/0XX_*.sql`）
都要在这里配一个同名的 `0XX_*.down.sql`。

## 1. 编号：顺延，不复用

- 新迁移编号顺延，**不得复用**已登记编号。
  `schema_migrations.filename` 是主键，复用同一个编号会让线上库的迁移记录错乱
  （旧迁移被当成新迁移跳过，或新迁移被当成旧迁移重放）。
- 已占用：001–052、053、054。下一个可用编号是 **055**。

## 2. 幂等：重复执行不报错，中断后重跑能补齐

- MySQL 8 没有 `ADD INDEX IF NOT EXISTS`，也没有 `ADD COLUMN IF NOT EXISTS`，
  所以统一写法是：先查 `information_schema` 判断对象在不在，再决定要不要执行。
  参考 `server/sql/053_ranked_match_players_user_index.sql` 与 `055_ranked_profiles_indexes.sql`。
- 上行迁移里不放不可重放的动作（删数据、清表）。数据修补要么落进新表，
  要么在 down 脚本里单独标注。

## 3. down 脚本：默认只回滚结构，不删数据

- 文件名：与上行迁移同名，加 `.down.sql` 后缀。
- 默认**只回滚结构**（删索引、删列、还原列定义），**不删数据**。
- 确实需要删数据的，文件头必须写一行 `-- DESTRUCTIVE: <删什么、为什么>`，
  执行前要人工确认，不能顺手就跑。
- down 脚本同样要幂等：对象已经不在就跳过。

## 4. 执行方式

```
node server/scripts/migrate-down.js 055_ranked_profiles_indexes
```

- 脚本用与 `migrate.js` 相同的 root 连接方式（DB_ROOT_SOCKET / DB_ROOT_USER / DB_ROOT_PASSWORD）。
- 它只跑 `server/sql/down/<名字>.down.sql` 一个文件，不动 `schema_migrations`：
  上行迁移已经登记过，回滚结构之后重新跑一次 `migrate.js` 会把缺的索引补回来
  （迁移文件是幂等的），这样「回滚 → 再上」是闭环。
- 多个迁移要一起回滚时，按编号**从大到小**逐个执行。

## 5. 存储过程与授权

- 存储过程的唯一权威副本在 `server/sql/procedures/`，不进 `schema_migrations`，
  `migrate.js` 每次都重建。
- MySQL 的 `DROP PROCEDURE` 会**连带删掉**该过程上的 `GRANT EXECUTE`，
  所以授权签发与过程重建的先后顺序很关键，见 `migrate.js` 里的授权段注释。

## 6. 发版与回滚

- `scripts/release.ps1` 的「回滚含数据库」分支（发版前 mysqldump 备份、
  回滚时按 down 脚本回滚或从备份恢复）属于 C 批，尚未实现；
  在它落地之前，本目录的 down 脚本是人工执行的兜底手段。
