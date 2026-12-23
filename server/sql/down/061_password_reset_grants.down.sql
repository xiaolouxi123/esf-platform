-- 061 回滚：删除临时密码有效期登记表。
-- 只有确认没有账号正处在「必须改密」状态（否则他们会卡在登录校验上）时才执行。
DROP TABLE IF EXISTS password_reset_grants;
