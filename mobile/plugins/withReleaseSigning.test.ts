import {
  R8_PROPERTIES,
  RELEASE_SIGNING_VARS,
  injectProguardRules,
  injectReleaseSigning,
  missingSigningVars,
} from './withReleaseSigning';

/** Expo SDK 58 `expo prebuild --platform android` 生成的 build.gradle 关键片段。 */
const BUILD_GRADLE = `apply plugin: "com.android.application"

android {
    namespace 'dev.unifold.mobile'
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            def enableShrinkResources = findProperty('android.enableShrinkResourcesInReleaseBuilds') ?: 'false'
            shrinkResources enableShrinkResources.toBoolean()
            minifyEnabled enableMinifyInReleaseBuilds
            proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"
        }
    }
}
`;

const signingSection = (gradle: string) => {
  const start = gradle.indexOf('// @unifold-release-signing:begin');
  const end = gradle.indexOf('// @unifold-release-signing:end');
  return gradle.slice(start, end);
};

describe('withReleaseSigning 注入 release 签名', () => {
  it('把 release buildType 指向 release 签名，debug 仍用 debug 签名', () => {
    const out = injectReleaseSigning(BUILD_GRADLE);
    expect(out).toContain('signingConfig signingConfigs.release');
    expect(out).toContain('debug {\n            signingConfig signingConfigs.debug');
    expect(out).not.toContain('release {\n            // Caution! In production, you need to generate your own keystore file.\n            signingConfig signingConfigs.debug');
  });

  it('四个签名变量只按名字读取，不写死任何口令或 keystore 路径', () => {
    const section = signingSection(injectReleaseSigning(BUILD_GRADLE));
    for (const name of RELEASE_SIGNING_VARS) expect(section).toContain(name);
    expect(section).toContain('System.getenv(name)');
    expect(section).toContain('project.findProperty(name)');
    expect(section).not.toMatch(/storePassword\s+['"]/);
    expect(section).not.toMatch(/keyPassword\s+['"]/);
    expect(section).not.toMatch(/storeFile\s+file\(['"]\//);
  });

  it('缺变量不影响 prebuild，只有 release 任务才抛清晰指引错误', () => {
    const out = injectReleaseSigning(BUILD_GRADLE);
    expect(out).toContain('gradle.taskGraph.whenReady');
    expect(out).toContain('GradleException');
    expect(out).toContain('UNIFOLD_RELEASE_SIGNING_MISSING');
    expect(out).toContain('mobile/BUILD.md');
    expect(out).toMatch(/contains\('release'\)/);
  });

  it('重复注入幂等（prebuild 多次不会重复插入）', () => {
    const once = injectReleaseSigning(BUILD_GRADLE);
    expect(injectReleaseSigning(once)).toBe(once);
    expect(once.split('// @unifold-release-signing:begin')).toHaveLength(2);
    expect(once.split('// @unifold-release-signing-guard:begin')).toHaveLength(2);
  });

  it('模板缺 signingConfigs / release 块时直接报错，不静默跳过', () => {
    expect(() => injectReleaseSigning('android {\n}\n')).toThrow(/signingConfigs/);
    expect(() => injectReleaseSigning('android {\n    signingConfigs {\n    }\n}\n')).toThrow(/release buildType/);
  });
});

describe('withReleaseSigning 的 R8 瘦身', () => {
  it('打开代码缩减与无用资源裁剪', () => {
    expect(R8_PROPERTIES).toEqual({
      'android.enableMinifyInReleaseBuilds': 'true',
      'android.enableShrinkResourcesInReleaseBuilds': 'true',
    });
  });

  it('keep 规则覆盖 Hermes / JNI，且重复注入幂等', () => {
    const once = injectProguardRules('# Add any project specific keep options here:\n');
    expect(once).toContain('-keep class com.facebook.hermes.unicode.** { *; }');
    expect(once).toContain('-keep class com.facebook.jni.** { *; }');
    expect(once).toContain('-dontwarn com.facebook.**');
    expect(injectProguardRules(once)).toBe(once);
    expect(once.split('# @unifold-release-r8:begin')).toHaveLength(2);
  });

  it('空文件也能注入', () => {
    expect(injectProguardRules('')).toContain('# @unifold-release-r8:begin');
  });
});

describe('missingSigningVars', () => {
  it('只回缺失的变量名，绝不回变量值', () => {
    const env = {
      UNIFOLD_UPLOAD_STORE_FILE: '/outside/repo/upload.jks',
      UNIFOLD_UPLOAD_STORE_PASSWORD: 'not-a-real-password',
    };
    const missing = missingSigningVars(env);
    expect(missing).toEqual(['UNIFOLD_UPLOAD_KEY_ALIAS', 'UNIFOLD_UPLOAD_KEY_PASSWORD']);
    expect(JSON.stringify(missing)).not.toContain('not-a-real-password');
    expect(JSON.stringify(missing)).not.toContain('/outside/repo');
  });

  it('四个变量齐全时为空', () => {
    const env = Object.fromEntries(RELEASE_SIGNING_VARS.map((name) => [name, 'x']));
    expect(missingSigningVars(env)).toEqual([]);
  });
});
