# Выпуск сайта stonekeep.pl через GitHub Actions

Состояние: workflow [deploy-site.yml](../../.github/workflows/deploy-site.yml) подготовлен, но не включён. В AWS ничего не создано, запусков не было.

Сайт отдаётся из S3 через CloudFront (видно по заголовкам ответа, проверено 2026-12-15). Имя бакета, ID distribution и аккаунт в репозитории не хранятся.

## Что сделать один раз

1. В GitHub создать environment `production`, разрешить в нём только ветку `main`, при желании добавить обязательного утверждающего.
2. Добавить в environment переменные `SITE_BUCKET`, `SITE_DISTRIBUTION_ID`, `SITE_REGION`, `SITE_ACCOUNT_ID`, `SITE_DEPLOY_ROLE_ARN`. Это не секреты, но в открытый код их переносить не нужно.
3. В AWS добавить провайдера OIDC `token.actions.githubusercontent.com` (если его нет) и отдельную роль. Существующие роли не менять.
4. Включить версионирование бакета: на нём основан откат. Без него workflow остановится до загрузки.

Trust policy роли. У этого репозитория включён неизменяемый subject с числовыми ID (проверено через `GET /repos/stonekeep-pl/stonekeep/actions/oidc/customization/sub` 2026-12-15), поэтому обычная запись `repo:stonekeep-pl/stonekeep:…` не подойдёт:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:stonekeep-pl@354983963/stonekeep@1452907388:environment:production"
        }
      }
    }
  ]
}
```

Точное значение `sub` перед включением сверить по первому запуску с `dry_run`: в этой среде токен не выпускался.

Права роли: `s3:PutObject` на объекты сайта, `s3:ListBucket` и `s3:GetBucketVersioning` на бакет, `cloudfront:GetDistribution`, `cloudfront:CreateInvalidation`, `cloudfront:GetInvalidation` на одну distribution. Права удаления нет намеренно.

## Выпуск

1. Собрать и проверить сайт, получить манифест: `node packages/site/build.mjs`, затем `node packages/site/manifest.mjs packages/site/dist manifest.json`. `lastmod` в `sitemap.xml` зависит от даты сборки, поэтому сборка и запуск должны быть в один день по UTC.
2. Запустить workflow на `main` с SHA-256 файла `manifest.json` и `dry_run: true`, просмотреть список.
3. Повторить с `dry_run: false`. Workflow сверит каждый файл до загрузки и живой сайт после неё.

## Откат

Предыдущие версии объектов остаются в бакете. Вернуть нужную версию (`aws s3api list-object-versions`, затем `copy-object` с `versionId`), сначала ресурсы, HTML последним, и сбросить кэш тех же путей. Файлы, добавленные новым выпуском, можно оставить: старый HTML на них не ссылается.
