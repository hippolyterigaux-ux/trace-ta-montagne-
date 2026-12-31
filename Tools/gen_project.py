#!/usr/bin/env python3
"""Génère Rafale.xcodeproj à partir des fichiers présents dans App/, Watch/ et Shared/.
À relancer après avoir ajouté ou supprimé un fichier source :  python3 Tools/gen_project.py"""
import hashlib, os

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

def uid(*parts):
    return hashlib.md5("/".join(parts).encode()).hexdigest()[:24].upper()

def q(s):
    return s if s.replace("_", "").replace(".", "").replace("/", "").isalnum() else '"' + s.replace('"', '\\"') + '"'

def listing(folder, exts):
    return sorted(f for f in os.listdir(os.path.join(ROOT, folder)) if os.path.splitext(f)[1] in exts)

TYPES = {".swift": "sourcecode.swift", ".json": "text.json", ".xcassets": "folder.assetcatalog",
         ".plist": "text.plist.xml", ".entitlements": "text.plist.entitlements"}

folders = {
    "Shared": listing("Shared", {".swift"}),
    "App": listing("App", {".swift", ".json", ".xcassets"}),
    "Watch": listing("Watch", {".swift", ".xcassets"}),
    "Config": listing("Config", {".plist", ".entitlements"}),
}
targets = {
    "Rafale": dict(sources=[("App", f) for f in folders["App"] if f.endswith(".swift")] + [("Shared", f) for f in folders["Shared"]],
                   resources=[("App", f) for f in folders["App"] if not f.endswith(".swift")]),
    "RafaleWatch": dict(sources=[("Watch", f) for f in folders["Watch"] if f.endswith(".swift")] + [("Shared", f) for f in folders["Shared"]],
                        resources=[("Watch", f) for f in folders["Watch"] if not f.endswith(".swift")]),
}

out = ["// !$*UTF8*$!", "{", "\tarchiveVersion = 1;", "\tclasses = {", "\t};", "\tobjectVersion = 56;", "\tobjects = {", ""]
def section(name, lines):
    out.append(f"/* Begin {name} section */"); out.extend(lines); out.append(f"/* End {name} section */"); out.append("")

# Fichiers compilés ou copiés
build = []
for t, spec in targets.items():
    for kind in ("sources", "resources"):
        for folder, f in spec[kind]:
            build.append(f"\t\t{uid('build', t, folder, f)} /* {f} */ = {{isa = PBXBuildFile; fileRef = {uid('file', folder, f)} /* {f} */; }};")
build.append(f"\t\t{uid('build', 'embedwatch')} /* RafaleWatch.app */ = {{isa = PBXBuildFile; fileRef = {uid('product', 'RafaleWatch')} /* RafaleWatch.app */; settings = {{ATTRIBUTES = (RemoveHeadersOnCopy, ); }}; }};")
section("PBXBuildFile", build)

section("PBXContainerItemProxy", [
    f"\t\t{uid('proxy')} /* PBXContainerItemProxy */ = {{", "\t\t\tisa = PBXContainerItemProxy;",
    f"\t\t\tcontainerPortal = {uid('project')} /* Project object */;", "\t\t\tproxyType = 1;",
    f"\t\t\tremoteGlobalIDString = {uid('target', 'RafaleWatch')};", "\t\t\tremoteInfo = RafaleWatch;", "\t\t};"])

section("PBXCopyFilesBuildPhase", [
    f"\t\t{uid('phase', 'embedwatch')} /* Embed Watch Content */ = {{", "\t\t\tisa = PBXCopyFilesBuildPhase;",
    "\t\t\tbuildActionMask = 2147483647;", '\t\t\tdstPath = "$(CONTENTS_FOLDER_PATH)/Watch";', "\t\t\tdstSubfolderSpec = 16;",
    "\t\t\tfiles = (", f"\t\t\t\t{uid('build', 'embedwatch')} /* RafaleWatch.app */,", "\t\t\t);",
    '\t\t\tname = "Embed Watch Content";', "\t\t\trunOnlyForDeploymentPostprocessing = 0;", "\t\t};"])

refs = []
for folder, files in folders.items():
    for f in files:
        refs.append(f"\t\t{uid('file', folder, f)} /* {f} */ = {{isa = PBXFileReference; lastKnownFileType = {TYPES[os.path.splitext(f)[1]]}; path = {q(f)}; sourceTree = \"<group>\"; }};")
for t in targets:
    refs.append(f"\t\t{uid('product', t)} /* {t}.app */ = {{isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = {t}.app; sourceTree = BUILT_PRODUCTS_DIR; }};")
section("PBXFileReference", refs)

section("PBXFrameworksBuildPhase", sum([[
    f"\t\t{uid('phase', 'frameworks', t)} /* Frameworks */ = {{", "\t\t\tisa = PBXFrameworksBuildPhase;",
    "\t\t\tbuildActionMask = 2147483647;", "\t\t\tfiles = (", "\t\t\t);", "\t\t\trunOnlyForDeploymentPostprocessing = 0;", "\t\t};"] for t in targets], []))

groups = [f"\t\t{uid('group', 'main')} = {{", "\t\t\tisa = PBXGroup;", "\t\t\tchildren = ("]
groups += [f"\t\t\t\t{uid('group', g)} /* {g} */," for g in list(folders) + ["Products"]]
groups += ["\t\t\t);", '\t\t\tsourceTree = "<group>";', "\t\t};"]
for folder, files in folders.items():
    groups += [f"\t\t{uid('group', folder)} /* {folder} */ = {{", "\t\t\tisa = PBXGroup;", "\t\t\tchildren = ("]
    groups += [f"\t\t\t\t{uid('file', folder, f)} /* {f} */," for f in files]
    groups += ["\t\t\t);", f"\t\t\tpath = {folder};", '\t\t\tsourceTree = "<group>";', "\t\t};"]
groups += [f"\t\t{uid('group', 'Products')} /* Products */ = {{", "\t\t\tisa = PBXGroup;", "\t\t\tchildren = ("]
groups += [f"\t\t\t\t{uid('product', t)} /* {t}.app */," for t in targets]
groups += ["\t\t\t);", "\t\t\tname = Products;", '\t\t\tsourceTree = "<group>";', "\t\t};"]
section("PBXGroup", groups)

native = []
for t in targets:
    phases = ["sources", "frameworks", "resources"] + (["embedwatch"] if t == "Rafale" else [])
    native += [f"\t\t{uid('target', t)} /* {t} */ = {{", "\t\t\tisa = PBXNativeTarget;",
               f"\t\t\tbuildConfigurationList = {uid('configlist', t)} /* Build configuration list for PBXNativeTarget \"{t}\" */;",
               "\t\t\tbuildPhases = ("]
    native += [f"\t\t\t\t{uid('phase', p, t) if p != 'embedwatch' else uid('phase', 'embedwatch')}," for p in phases]
    native += ["\t\t\t);", "\t\t\tbuildRules = (", "\t\t\t);", "\t\t\tdependencies = ("]
    if t == "Rafale": native.append(f"\t\t\t\t{uid('dependency')} /* PBXTargetDependency */,")
    native += ["\t\t\t);", f"\t\t\tname = {t};", f"\t\t\tproductName = {t};",
               f"\t\t\tproductReference = {uid('product', t)} /* {t}.app */;",
               '\t\t\tproductType = "com.apple.product-type.application";', "\t\t};"]
section("PBXNativeTarget", native)

section("PBXProject", [
    f"\t\t{uid('project')} /* Project object */ = {{", "\t\t\tisa = PBXProject;", "\t\t\tattributes = {",
    "\t\t\t\tBuildIndependentTargetsInParallel = 1;", "\t\t\t\tLastSwiftUpdateCheck = 1500;", "\t\t\t\tLastUpgradeCheck = 1500;", "\t\t\t};",
    f"\t\t\tbuildConfigurationList = {uid('configlist', 'project')} /* Build configuration list for PBXProject \"Rafale\" */;",
    '\t\t\tcompatibilityVersion = "Xcode 14.0";', "\t\t\tdevelopmentRegion = fr;", "\t\t\thasScannedForEncodings = 0;",
    "\t\t\tknownRegions = (", "\t\t\t\tfr,", "\t\t\t\tBase,", "\t\t\t);", f"\t\t\tmainGroup = {uid('group', 'main')};",
    f"\t\t\tproductRefGroup = {uid('group', 'Products')} /* Products */;", '\t\t\tprojectDirPath = "";', '\t\t\tprojectRoot = "";',
    "\t\t\ttargets = ("] + [f"\t\t\t\t{uid('target', t)} /* {t} */," for t in targets] + ["\t\t\t);", "\t\t};"])

def phase(isa, key, t, files):
    lines = [f"\t\t{uid('phase', key, t)} /* {isa} */ = {{", f"\t\t\tisa = {isa};", "\t\t\tbuildActionMask = 2147483647;", "\t\t\tfiles = ("]
    lines += [f"\t\t\t\t{uid('build', t, folder, f)} /* {f} */," for folder, f in files]
    return lines + ["\t\t\t);", "\t\t\trunOnlyForDeploymentPostprocessing = 0;", "\t\t};"]
section("PBXResourcesBuildPhase", sum([phase("PBXResourcesBuildPhase", "resources", t, s["resources"]) for t, s in targets.items()], []))
section("PBXSourcesBuildPhase", sum([phase("PBXSourcesBuildPhase", "sources", t, s["sources"]) for t, s in targets.items()], []))

section("PBXTargetDependency", [
    f"\t\t{uid('dependency')} /* PBXTargetDependency */ = {{", "\t\t\tisa = PBXTargetDependency;",
    f"\t\t\ttarget = {uid('target', 'RafaleWatch')} /* RafaleWatch */;", f"\t\t\ttargetProxy = {uid('proxy')} /* PBXContainerItemProxy */;", "\t\t};"])

COMMON = {
    "ALWAYS_SEARCH_USER_PATHS": "NO", "CLANG_ENABLE_MODULES": "YES", "CLANG_ENABLE_OBJC_ARC": "YES", "ENABLE_STRICT_OBJC_MSGSEND": "YES",
    "GCC_NO_COMMON_BLOCKS": "YES", "LOCALIZATION_PREFERS_STRING_CATALOGS": "YES", "SWIFT_VERSION": "5.0",
    # Identifiant de l'app : à personnaliser ici, une seule fois (la montre en dérive le sien).
    "APP_BUNDLE_ID": "com.rafale.app", "MARKETING_VERSION": "1.0", "CURRENT_PROJECT_VERSION": "1",
}
PROJECT = {
    "Debug": dict(COMMON, DEBUG_INFORMATION_FORMAT="dwarf", ENABLE_TESTABILITY="YES", GCC_OPTIMIZATION_LEVEL="0", ONLY_ACTIVE_ARCH="YES",
                  SWIFT_ACTIVE_COMPILATION_CONDITIONS="DEBUG", SWIFT_OPTIMIZATION_LEVEL="-Onone"),
    "Release": dict(COMMON, DEBUG_INFORMATION_FORMAT="dwarf-with-dsym", ENABLE_NS_ASSERTIONS="NO", SWIFT_COMPILATION_MODE="wholemodule", VALIDATE_PRODUCT="YES"),
}
TARGET = {
    "Rafale": {
        "ASSETCATALOG_COMPILER_APPICON_NAME": "AppIcon", "ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME": "AccentColor",
        "CODE_SIGN_STYLE": "Automatic", "GENERATE_INFOPLIST_FILE": "YES", "INFOPLIST_KEY_CFBundleDisplayName": "Rafale",
        "INFOPLIST_KEY_LSApplicationCategoryType": "public.app-category.sports",
        "INFOPLIST_KEY_UIApplicationSceneManifest_Generation": "YES", "INFOPLIST_KEY_UILaunchScreen_Generation": "YES",
        "INFOPLIST_KEY_UISupportedInterfaceOrientations": "UIInterfaceOrientationPortrait",
        "IPHONEOS_DEPLOYMENT_TARGET": "17.0", "LD_RUNPATH_SEARCH_PATHS": "$(inherited) @executable_path/Frameworks",
        "PRODUCT_BUNDLE_IDENTIFIER": "$(APP_BUNDLE_ID)", "PRODUCT_NAME": "$(TARGET_NAME)", "SDKROOT": "iphoneos",
        "SWIFT_EMIT_LOC_STRINGS": "YES", "TARGETED_DEVICE_FAMILY": "1",
    },
    "RafaleWatch": {
        "ASSETCATALOG_COMPILER_APPICON_NAME": "AppIcon", "ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME": "AccentColor",
        "CODE_SIGN_ENTITLEMENTS": "Config/Watch.entitlements", "CODE_SIGN_STYLE": "Automatic", "GENERATE_INFOPLIST_FILE": "YES",
        "INFOPLIST_FILE": "Config/Watch-Info.plist", "INFOPLIST_KEY_CFBundleDisplayName": "Rafale",
        "LD_RUNPATH_SEARCH_PATHS": "$(inherited) @executable_path/Frameworks",
        "PRODUCT_BUNDLE_IDENTIFIER": "$(APP_BUNDLE_ID).watchkitapp", "PRODUCT_NAME": "$(TARGET_NAME)", "SDKROOT": "watchos",
        "SKIP_INSTALL": "YES", "SWIFT_EMIT_LOC_STRINGS": "YES", "TARGETED_DEVICE_FAMILY": "4", "WATCHOS_DEPLOYMENT_TARGET": "10.0",
    },
}
configs, lists = [], []
for owner, table in [("project", PROJECT)] + [(t, {"Debug": TARGET[t], "Release": TARGET[t]}) for t in targets]:
    for name, settings in table.items():
        configs += [f"\t\t{uid('config', owner, name)} /* {name} */ = {{", "\t\t\tisa = XCBuildConfiguration;", "\t\t\tbuildSettings = {"]
        configs += [f"\t\t\t\t{k} = {q(v)};" for k, v in sorted(settings.items())]
        configs += ["\t\t\t};", f"\t\t\tname = {name};", "\t\t};"]
    kind = "PBXProject" if owner == "project" else "PBXNativeTarget"
    label = "Rafale" if owner == "project" else owner
    lists += [f"\t\t{uid('configlist', owner)} /* Build configuration list for {kind} \"{label}\" */ = {{", "\t\t\tisa = XCConfigurationList;",
              "\t\t\tbuildConfigurations = (", f"\t\t\t\t{uid('config', owner, 'Debug')} /* Debug */,", f"\t\t\t\t{uid('config', owner, 'Release')} /* Release */,",
              "\t\t\t);", "\t\t\tdefaultConfigurationIsVisible = 0;", "\t\t\tdefaultConfigurationName = Release;", "\t\t};"]
section("XCBuildConfiguration", configs)
section("XCConfigurationList", lists)

out += ["\t};", f"\trootObject = {uid('project')} /* Project object */;", "}", ""]
os.makedirs(os.path.join(ROOT, "Rafale.xcodeproj"), exist_ok=True)
with open(os.path.join(ROOT, "Rafale.xcodeproj", "project.pbxproj"), "w") as f:
    f.write("\n".join(out))
print("Rafale.xcodeproj écrit :", sum(len(s["sources"]) for s in targets.values()), "fichiers source dans", len(targets), "cibles")
