/**
 * Expo Config Plugin：给 `expo prebuild --platform android` 生成的工程注入 release 签名配置、
 * R8 代码缩减/资源裁剪开关与 keep 规则（M9-T16）。签名材料只从机器环境变量或
 * `~/.gradle/gradle.properties` 读取（AGENTS.md 铁律 5），仓库内零密钥零口令；缺变量不影响
 * prebuild 与 debug 构建，只有真正执行 release 任务时抛清晰指引错误，绝不回退 debug 签名。
 * 注入按标记幂等，重复 prebuild 不会重复插入。
 */
const { existsSync, readFileSync, writeFileSync } = require('fs');
const { join } = require('path');
const { withAppBuildGradle, withDangerousMod, withGradleProperties } = require('expo/config-plugins');

const RELEASE_SIGNING_VARS = ['UNIFOLD_UPLOAD_STORE_FILE', 'UNIFOLD_UPLOAD_STORE_PASSWORD', 'UNIFOLD_UPLOAD_KEY_ALIAS', 'UNIFOLD_UPLOAD_KEY_PASSWORD'];
const SIGNING_BEGIN = '// @unifold-release-signing:begin';
const SIGNING_END = '// @unifold-release-signing:end';
const GUARD_BEGIN = '// @unifold-release-signing-guard:begin';
const GUARD_END = '// @unifold-release-signing-guard:end';
const R8_BEGIN = '# @unifold-release-r8:begin';
const R8_END = '# @unifold-release-r8:end';
const R8_PROPERTIES = { 'android.enableMinifyInReleaseBuilds': 'true', 'android.enableShrinkResourcesInReleaseBuilds': 'true' };
const NOTE = '（由 mobile/plugins/withReleaseSigning.js 注入，勿手改）';

function signingConfigBlock() {
  return [
    `        ${SIGNING_BEGIN}${NOTE}`,
    '        // 只从机器环境变量或 ~/.gradle/gradle.properties 读取；仓库内零密钥（AGENTS.md 铁律 5）。',
    '        release {',
    "            def unifoldValue = { String name -> System.getenv(name) ?: project.findProperty(name) }; def unifoldStore = unifoldValue('UNIFOLD_UPLOAD_STORE_FILE')",
    '            // 缺变量时指向占位路径，由下面的 task graph 检查先给清晰指引；绝不回退 debug 签名。',
    "            storeFile file(unifoldStore ?: 'unifold-release-signing-missing.keystore')",
    "            storePassword unifoldValue('UNIFOLD_UPLOAD_STORE_PASSWORD'); keyAlias unifoldValue('UNIFOLD_UPLOAD_KEY_ALIAS'); keyPassword unifoldValue('UNIFOLD_UPLOAD_KEY_PASSWORD')",
    '        }',
    `        ${SIGNING_END}`,
  ].join('\n');
}

function signingGuardBlock() {
  const list = JSON.stringify(RELEASE_SIGNING_VARS).replace(/"/g, "'");
  return [
    `${GUARD_BEGIN}${NOTE}`,
    `def unifoldMissingSigningVars = ${list}.findAll { name -> !(System.getenv(name) ?: project.findProperty(name)) }`,
    "gradle.taskGraph.whenReady { graph -> def unifoldReleaseTask = graph.allTasks.find { it.name.toLowerCase().contains('release') }",
    '    if (unifoldReleaseTask != null && !unifoldMissingSigningVars.isEmpty()) {',
    '        throw new GradleException(',
    "            'UNIFOLD_RELEASE_SIGNING_MISSING: release 构建缺少签名变量 ' + unifoldMissingSigningVars.join(', ') + '。\\n' +",
    "            '请用机器环境变量或 ~/.gradle/gradle.properties 提供这四个 UNIFOLD_UPLOAD_* 变量，STORE_FILE 指向仓库外 keystore；' +",
    "            '详见 mobile/BUILD.md。Missing Android release signing variables: ' + unifoldMissingSigningVars.join(', ') + '.'",
    '        )',
    '    } }',
    GUARD_END,
  ].join('\n');
}

function proguardBlock() {
  return [
    `${R8_BEGIN}${NOTE}`,
    '# RN 的 AAR 与 Expo 模块自带 consumer 规则；这里只补缺了就启动即崩的入口。',
    '-keep class com.facebook.hermes.unicode.** { *; }',
    '-keep class com.facebook.jni.** { *; }',
    '-dontwarn com.facebook.**',
    R8_END,
  ].join('\n');
}

function injectSigningConfig(contents) {
  if (contents.includes(SIGNING_BEGIN)) return contents;
  const at = contents.indexOf('signingConfigs {');
  if (at < 0) throw new Error('withReleaseSigning: android/app/build.gradle 里没找到 signingConfigs 块');
  const insertAt = at + 'signingConfigs {'.length;
  return `${contents.slice(0, insertAt)}\n${signingConfigBlock()}${contents.slice(insertAt)}`;
}

function injectReleaseBuildType(contents) {
  const buildTypesAt = contents.indexOf('buildTypes {');
  const releaseAt = buildTypesAt < 0 ? -1 : contents.indexOf('release {', buildTypesAt);
  if (releaseAt < 0) throw new Error('withReleaseSigning: android/app/build.gradle 里没找到 release buildType');
  const tail = contents.slice(releaseAt);
  if (!tail.includes('signingConfig signingConfigs.debug')) return contents;
  return contents.slice(0, releaseAt) + tail.replace('signingConfig signingConfigs.debug', 'signingConfig signingConfigs.release');
}

function injectSigningGuard(contents) {
  return contents.includes(GUARD_BEGIN) ? contents : `${contents.replace(/\s*$/, '')}\n\n${signingGuardBlock()}\n`;
}

function injectReleaseSigning(contents) {
  return injectSigningGuard(injectReleaseBuildType(injectSigningConfig(contents)));
}

function injectProguardRules(existing) {
  const base = (existing || '').replace(/\s*$/, '');
  if (base.includes(R8_BEGIN)) return `${base}\n`;
  return `${base ? `${base}\n\n` : ''}${proguardBlock()}\n`;
}

const missingSigningVars = (env = process.env) => RELEASE_SIGNING_VARS.filter((name) => !env[name]);

function withReleaseSigning(config) {
  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') throw new Error('withReleaseSigning: 只支持 Groovy 版 android/app/build.gradle');
    cfg.modResults.contents = injectReleaseSigning(cfg.modResults.contents);
    return cfg;
  });
  config = withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(R8_PROPERTIES)) {
      const found = cfg.modResults.find((item) => item.type === 'property' && item.key === key);
      if (found) found.value = value; else cfg.modResults.push({ type: 'property', key, value });
    }
    return cfg;
  });
  config = withDangerousMod(config, ['android', async (cfg) => {
    const file = join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
    const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
    writeFileSync(file, injectProguardRules(current));
    return cfg;
  }]);
  return config;
}

module.exports = withReleaseSigning;
Object.assign(module.exports, { RELEASE_SIGNING_VARS, R8_PROPERTIES, injectReleaseSigning, injectProguardRules, missingSigningVars });
