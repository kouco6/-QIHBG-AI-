export const dingTalkLoginText = {
  divider: '或',
  button: '钉钉扫码登录',
  descriptionPrefix: '首次使用将创建普通',
  descriptionSuffix: '账号',
  errors: {
    disabled: '钉钉登录尚未配置，请使用账号密码登录。',
    state: '钉钉登录已过期或校验失败，请重新扫码。',
    cancelled: '已取消钉钉授权，可重新扫码登录。',
    provider: '钉钉授权暂不可用，请重试或联系管理员检查应用权限。',
    organization: '请使用本企业的钉钉账号登录。',
    account: '平台账号已停用或需要先完成密码修改，请联系管理员。',
    busy: '登录请求较多，请稍后重试。',
    storage: '平台账号存储暂不可用，请稍后重新登录。',
  } as Record<string, string>,
}
