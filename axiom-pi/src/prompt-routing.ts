/**
 * User-prompt skill routing, ported from Axiom's Claude Code
 * UserPromptSubmit hook (`user-prompt-submit.py`). Pure functions —
 * no I/O, no subprocesses. Patterns and match order match the Python
 * hook byte-for-byte (source of truth for the high-precision layer).
 */

/** Cap scanned prompt length — iOS keywords appear early. */
const PROMPT_SCAN_LIMIT = 2000;

/** Minimum prompt length before routing is considered. */
const MIN_PROMPT_LENGTH = 5;

/** Max router skills injected per turn (more is noise). */
const MAX_MATCHES = 3;

// Negative gate (recall-favoring). A non-iOS keyword only suppresses routing
// when NO positive iOS signal is also present — mixed prompts still route.
const NON_IOS_KEYWORD = new RegExp("typescript|react(?!\\s*native)|angular|vue\\.js|django|flask|rails|node\\.js|nodejs|npm |yarn |webpack|docker|kubernetes|python\\b|java\\b(?!script)|kotlin|android|flutter|unreal|godot|steam\\s*deck|shopify|woocommerce|\\bsaas\\b");
const IOS_SIGNAL = new RegExp("\\bswift\\b|swiftui|swiftdata|\\bxcode|xcworkspace|xcodeproj|\\bobjective-c\\b|\\bobjc\\b|\\bios\\b|ipados|watchos|tvos|visionos|\\biphone|\\bipad|apple\\s*(watch|tv)|vision\\s*pro|uikit|appkit|cocoapod|swift\\s*package|testflight|app\\s*store\\s*connect|provisioning\\s*profile|\\bxcrun\\b|\\blldb\\b");

type RouteRule = {
  skill: string;
  pattern: RegExp;
  /** When true, rule is skipped while the pure non-iOS gate is active. */
  gated: boolean;
  /** Skip if this skill is already in matches (dedup within multi-rule skills). */
  dedup?: string;
};

// Rule order is priority order. First three list entries win (Python [:3]).
const ROUTE_RULES: readonly RouteRule[] = [
  { skill: "axiom-build", gated: true, pattern: new RegExp("build (fail|error|broken)|xcodebuild|simulator (crash|hang|won.t|not )|pod (install|update)|spm |swift package|linker (error|command)|module.{0,5}not found|derived data|code sign|provisioning|xcworkspace|xcodeproj|xcode (error|crash|hang|won.t)|build time|compile (error|slow|time)|lldb\\b|breakpoint.{0,10}(set|conditional|symbolic)|thread\\s*backtrace|\\bpo\\b.{0,10}(vs|variable|expression)|transport error|could not be established|\\bcoredevice\\b|dvtenablecoredevice|deploy(ing|ed)?.{0,30}(to\\s+)?(device|watch|phone|ipad|simulator|hardware|real\\s+device|physical\\s+device)|connect.{0,10}(to.{0,10})?(watch|device|phone|ipad|simulator)|device.{0,10}(not.{0,10}(connect|found|recogn|appear)|won.t.{0,10}(connect|appear|show))|cannot find symbol|cannot find.{0,15}in scope|use of unresolved identifier|undefined (symbol|reference)|works? (fine )?(in|on) (the )?simulator.{0,40}(fail|crash|broken|wrong|black|empty|hang).{0,15}(on|in).{0,10}(real |physical )?device|(crash|fail|broken|wrong|black|empty|hang)\\w*\\s+only\\s+on\\s+.{0,15}device|only\\s+(crash|fail|broken|hang)\\w*\\s+(on|in)\\s+.{0,15}device|(real|physical)\\s*device[- ]only|device[- ]only.{0,15}(crash|fail|broken)|after .{0,30}(updating|upgrading|installing) xcode") },
  { skill: "axiom-swiftui", gated: false, pattern: new RegExp("swiftui|@state\\b|@binding\\b|@observable\\b|@environment\\b|navigationstack|navigationsplitview|layout.{0,10}(break|bug|wrong|issue)|preview.{0,5}(crash|fail|not |won.t|broken)|view.{0,10}(not|won.t|doesn.t).{0,10}(updat|render|show|appear)|tabview|scroll.{0,20}(jank|lag|slow|stutter)") },
  { skill: "axiom-swiftui", gated: false, dedup: "axiom-swiftui", pattern: new RegExp("@previewable\\b|previewable\\s*\\(\\s*\\)|previewmodifier|makesharedcontext|preview.{0,15}(slow|takes? \\w+ seconds?|takes? forever|too slow|hang|never finish)|slow.{0,10}preview|#preview\\b|preview\\s+(variant|matrix|trait|modifier|canvas)|variant\\s*mode|preview\\s*pin|xcode_running_for_previews|development assets|sizethatfitslayout") },
  { skill: "axiom-swiftui", gated: true, dedup: "axiom-swiftui", pattern: new RegExp("animation.{0,5}(not|won.t|broken|stutter|jank)|\\.toolbar\\b|toolbaritem|toolbarplacement|\\.sheet|\\.fullscreencover|list\\b.{0,10}(scroll|slow|performance)") },
  { skill: "axiom-data", gated: false, pattern: new RegExp("swiftdata|core\\s*data|@model\\b|@query\\b|@relationship\\b|modelcontainer|modelcontext|cloudkit|ckrecord|cksyncengine|ckerror|ckshare|ckdatabase|ckcontainer|ckoperation|grdb|codable\\b|nsmanagedobject|fetchrequest") },
  { skill: "axiom-data", gated: true, dedup: "axiom-data", pattern: new RegExp("migration.{0,10}(crash|fail|data|schema|version)|sqlite\\b|sqlitedata|@table\\b.{0,10}(macro|column|model)|realm|schema.{0,5}(change|evolv|version)|foreign key constraint|no such column") },
  { skill: "axiom-concurrency", gated: false, pattern: new RegExp("actor[\\s-]isolated|sendable|@mainactor|data race|strict concurrency|swift 6.{0,5}concurren|task\\s*\\{|taskgroup|async\\s+(let|sequence|stream)|nonisolated|global\\s*actor|concurren.{0,5}(error|warning|violat|issue)|assumeisolated|@preconcurrency|@concurrent\\b|@isolated\\(") },
  { skill: "axiom-concurrency", gated: false, dedup: "axiom-concurrency", pattern: new RegExp("_dispatch_assert_queue_fail|_swift_task_checkisolated|swift_task_checkisolated|dispatch_assert_queue|isolation inheritance") },
  { skill: "axiom-concurrency", gated: false, dedup: "axiom-concurrency", pattern: new RegExp("different contexts|illegal attempt to establish a relationship|cross.{0,10}context.{0,10}thread|_pfcallcontext|_pfassertsafe") },
  { skill: "axiom-concurrency", gated: true, dedup: "axiom-concurrency", pattern: new RegExp("main thread.{0,10}(block|freeze|hang|busy)|block.{0,15}main thread|(freeze|hang|stuck|frozen).{0,15}(ui|the ui|interface|screen)|(ui|the ui|interface|screen|app)\\s+(freeze|hang|stuck|frozen)|freezes the (ui|app|screen|view)") },
  { skill: "axiom-performance", gated: false, pattern: new RegExp("memory leak|retain cycle|instruments\\b.{0,10}(profil|trace|template)|time profiler|allocations\\b.{0,5}(instrument|tool|track)|app launch.{0,5}(time|perf|slow|template|instrument)|launch time|pre-?main\\b|dyld\\b|static initializer|first frame|extended launch|xctapplicationlaunchmetric|mxapplaunchmetric|\\bcold launch\\b|\\bwarm launch\\b|\\b\\d{1,3}\\s*fps\\b|drops?.{0,10}to.{0,5}\\d+\\s*fps|frame\\s*rate.{0,15}(drop|low|stutter|janky|tank)|fps.{0,10}(drop|low|stutter|tank)|metrickit|mxmetric\\w*|mxdiagnostic\\w*|\\bmetricmanager\\b|statereporting|reportablemetadata|state reporter\\b|per-?state metrics|crashreportextension|crash\\s*report(er|ing)?\\s*extension|crashedprocess|(top functions|run comparisons?).{0,40}(instruments?\\b|profil|trace)|(instruments?\\b|profil|trace).{0,40}(top functions|run comparisons?)") },
  { skill: "axiom-performance", gated: true, dedup: "axiom-performance", pattern: new RegExp("performance.{0,10}(slow|issue|bad|poor)|profil.{0,5}(app|cpu|memory)|battery drain|energy.{0,5}(issue|audit)|memory.{0,5}(grow|pressure|warning)|(slow|slug|sluggish).{0,15}(launch|startup)|launch.{0,15}(slow|sluggish|regress|too long)|startup.{0,5}(time|slow|perf)|slow.{0,20}(after|when).{0,5}(tapping|tap).{0,15}(push|notification)|state reporting\\b") },
  { skill: "axiom-networking", gated: false, pattern: new RegExp("urlsession|network\\.framework|networkconnection\\b|nwconnection\\b|nwlistener") },
  { skill: "axiom-networking", gated: true, dedup: "axiom-networking", pattern: new RegExp("api.{0,5}(call|request|endpoint|fail)|http.{0,5}(request|error|status|timeout)|websocket|tls.{0,5}(handshake|error|fail)|certificate.{0,5}(pin|trust|error)") },
  { skill: "axiom-testing", gated: false, pattern: new RegExp("xctest|xcuitest|swift\\s*testing|@test\\b|@suite\\b|#expect\\b|ui\\s*test.{0,10}(fail|flak|slow|crash|record)|test.{0,10}(without simulator|faster|speed)") },
  { skill: "axiom-integration", gated: false, pattern: new RegExp("widgetkit|widgetcenter|reloadalltimelines|reloadtimelines|add.{0,10}widget|widget.{0,10}(timeline|entry|not updat|show|display)|widget.{0,30}(not updat|never updat|stale)|siri\\b|storekit|in-app purchase|iap\\b|subscription\\s*group|eventkit|ekevents|reminder.{0,5}(access|permiss)|cncontact|app\\s*intent|app\\s*shortcut|spotlight.{0,5}(index|search)|spotlightsearchtool|localization|string\\s*catalog|live\\s*activit|control\\s*center.{0,5}(widget|control)|push\\s*notif|background\\s*task|bgtask|timer.{0,5}(pattern|crash|dispatch)|accessorysetupkit|asaccessorysession|asdiscoverydescriptor|accessory\\s*(setup|pairing|picker)|weatherkit|weatherservice|callkit|cxprovider|pushkit|pkpushregistry|voip\\s*(push|call|app)|livecommunicationkit|conversationmanager|cxcalldirectory|caller\\s*id|call\\s*directory|livecalleridlookup|assetpack\\w*|ba-package|ba-serve|nsbundleresourcerequest|storedownloaderextension|badownloaderextension|pricingterms|billingplantype|commitmentinfo|redeemoption|offercoderedemption|presentoffercoderedeemsheet|bluetooth\\s*channel\\s*sounding|channelsounding|startchannelsoundingsession|cbchannelsounding") },
  { skill: "axiom-integration", gated: true, dedup: "axiom-integration", pattern: new RegExp("background\\s*assets\\b|asset\\s*packs?\\b|apple\\s*unity\\s*plug|on.?demand\\s*resources?\\b.{0,50}(deprecat|migrat|asset|tag|bundle|ios|xcode|app\\s*store|background\\s*assets)|(deprecat\\w*|migrat\\w*|odr)\\b.{0,40}on.?demand\\s*resources|retention\\s*messag\\w*.{0,60}(subscription|cancel|app\\s*store|storekit)|(subscription|cancel\\w*|storekit|app\\s*store).{0,60}retention\\s*messag|billing\\s*plan.{0,40}(subscription|commitment|iap|in.app|storekit|app\\s*store)|(subscription|commitment|iap|in.app|storekit|app\\s*store).{0,40}billing\\s*plan|(subscription|monthly|plan)s?\\b.{0,40}12.?month\\s*commitment|12.?month\\s*commitment.{0,40}(subscription|monthly|plan)|offer\\s*codes?\\b.{0,40}(redeem|redemption|storekit|app\\s*store|iap|in.app|sheet)|(redeem|redemption)\\w*.{0,30}offer\\s*codes?\\b") },
  { skill: "axiom-media", gated: false, pattern: new RegExp("avcapture|phpicker|photospicker|photo.{0,5}(library|picker|capture)|core\\s*haptics|haptic|now\\s*playing|shazamkit|audio\\s*recogni|avfoundation|carplay.{0,12}(audio|now|map\\s*panel|charging|mini\\s*player|overlay)|cpmappanel|allowsminiplayer|cpchargingstation|musickit|camera.{0,5}(capture|preview|session|app|launch)|front\\s*camera|center\\s*stage|deferred\\s*start|pro\\s*video\\s*storage|prores\\b|smart\\s*framing|dockkit|dockaccessory|dock\\s*accessory|motorized.{0,12}(stand|dock)") },
  { skill: "axiom-accessibility", gated: false, pattern: new RegExp("voiceover|accessibility.{0,10}(label|hint|trait|value|issue|audit|fix)|dynamic type|color contrast|wcag|a11y|accessib.{0,10}(element|identif|action)|speak\\s*screen|spoken\\s*content|accessibility\\s*reader|larger\\s*text\\b|accessibility\\s*nutrition|\\bdirect\\s*touch|activation\\s*point|(subtitle|caption)\\s*(styl|font|color|appearance|preview)|generated\\s*subtitle|(subtitle|caption)s?.{0,15}(video|player|avplayer)") },
  { skill: "axiom-ai", gated: false, pattern: new RegExp("foundation models|apple intelligence|@generable\\b|languagemodelsession|on-device.{0,5}(ai|model|ml)|@guide\\b.{0,10}(generat|struct)|private\\s*cloud\\s*compute|privatecloudcompute") },
  { skill: "axiom-ai", gated: false, pattern: new RegExp("coreml|core\\s*ml|mltensor|create\\s*ml|mlmodel|convert.{0,10}(pytorch|tensorflow|onnx).{0,10}(coreml|ios)|model.{0,10}(quantiz|compress|palettiz)|speech.{0,5}(recogni|analyz|to.text)") },
  { skill: "axiom-vision", gated: false, pattern: new RegExp("vision\\s*framework|visionkit|vnrequest|vndetect|vnclassif|vnrecogni|vncoreml|vnimage|vngenerateforeground|vngenerateattention|subject.{0,5}(segment|lift)|hand\\s*pose|body\\s*pose|text\\s*recogni|barcode.{0,5}(scan|detect)|document\\s*scan|datascanner") },
  { skill: "axiom-games", gated: false, pattern: new RegExp("spritekit|scenekit|realitykit|skscene|skspritenode|skphysics|realityview|arview|game.{0,5}(loop|scene|physics)|touchcontroller|tctouch|tcbutton|tcthumbstick|tccontrol|gccontroller|gcvirtualcontroller|gcspatialaccessory|extendedgamepad|gamecontroller") },
  { skill: "axiom-games", gated: true, dedup: "axiom-games", pattern: new RegExp("game\\s*controller|virtual\\s*controller|\\bgamepads?\\b|spatial\\s*accessor|controller.{0,12}home\\s*button|touch\\s*controls?\\b.{0,40}(game|gaming|\\bport(ed|ing)?\\b|controller|thumbstick|joystick|on.?screen)|(game|gaming|\\bport(ed|ing)?\\b|controller|thumbstick|joystick|on.?screen).{0,40}touch\\s*controls?\\b") },
  { skill: "axiom-graphics", gated: false, pattern: new RegExp("metal\\b.{0,10}(shader|render|migrat|buffer|texture|pipeline)|opengl.{0,10}(migrat|metal|convert)|gpu.{0,10}(render|compute)|promoti|variable.{0,5}refresh.{0,5}rate|usdkit|usdz\\b|gaussian\\s*splat|metalperftrace|mtltensor|tensorops|metalfx|projective\\s*texture|reverb\\s*mesh|realitykit|realityview") },
  { skill: "axiom-graphics", gated: true, dedup: "axiom-graphics", pattern: new RegExp("nav(igation)?\\s*mesh|neural\\s*render|metal\\s*tensor|\\busd\\b.{0,30}(file|stage|prim|layer|scene|asset|model|export|convert|composit)") },
  { skill: "axiom-shipping", gated: false, pattern: new RegExp("app store.{0,10}(reject|review|submiss|connect|metadata)|testflight|privacy manifest|app review|export compliance|age rating|app.{0,5}(submit|upload|distribut)|app\\s*clip|asset\\s*librar\\w*.{0,40}(app\\s*store|connect|review)|(app\\s*store|connect).{0,40}asset\\s*librar|creative\\s*assets?.{0,60}(app\\s*store|connect|submi|review)|(app\\s*store|connect).{0,60}creative\\s*assets?") },
  { skill: "axiom-shipping", gated: true, dedup: "axiom-shipping", pattern: new RegExp("retention\\s*messag\\w*.{0,60}(subscription|cancel|app\\s*store|storekit)|(subscription|cancel\\w*|storekit|app\\s*store).{0,60}retention\\s*messag|product\\s*page\\s*header|volume\\s*(purchas|pricing).{0,50}(subscription|seat|app\\s*store|\\basm\\b|\\babm\\b|apple)|(subscription|seat\\w*|app\\s*store|\\basm\\b|\\babm\\b).{0,50}volume\\s*(purchas|pricing)|group\\s*purchas|(group|organization)s?\\b.{0,20}subscription|subscription.{0,20}(group|organization)|(subscription|purchas\\w*|storekit|app\\s*store).{0,60}seat.{0,15}(count|pricing|assign)|seat.{0,15}(count|pricing|assign).{0,60}(subscription|purchas\\w*|storekit|volume\\s*pricing)") },
  { skill: "axiom-macos", gated: false, pattern: new RegExp("mac\\s*app(?:lication)?s?\\b|macos.{0,15}(app|build|sandbox|develop|distribut|notariz|menubar|window|toolbar|sign)|appkit|screencapturekit|scstream\\b|scshareablecontent|sccontentfilter|sccontentsharingpicker|scscreenshotmanager|screcordingoutput|nstoolbar|nsviewrepresentable|nshostingcontroller|nshostingview|nshostingmenu|nshostingscene|nsgesturerecognizerrepresentable|nsviewcontrollerrepresentable|nscontrol\\b|nsstatusitem|status\\s*items?\\b.{0,40}(window|menu|keyboard|expand)|menu\\s*bar.{0,15}status\\s*item|nswindowrestoration|encoderestorablestate|nsrefreshcontroller|nstextselectionmanager|nsglasseffect|cornerconfiguration|concentric.{0,10}corner|corner.{0,12}concentric|windowgroup|menubarextra|utilitywindow|commandmenu|commandgroup|focusedscenevalue|app\\s*sandbox|sandbox.{0,10}(violat|entitlement|bookmark)|security.{0,5}scoped|notariz|notarytool|developer\\s*id|hardened\\s*runtime|sparkle.{0,5}(update|framework|auto)|\\.dmg\\b|distribut.{0,10}outside|menu\\s*bar.{0,5}(extra|command|item)") },
  { skill: "axiom-watchos", gated: false, pattern: new RegExp("\\bwatchos\\b|apple\\s*watch|wcsession|watchconnectivity|watch\\s*connectiv|smart\\s*stack.{0,10}widget|\\bcomplications?\\b|relevancekit|clockkit|wkapplication|wkinterface|digital\\s*crown") },
  { skill: "axiom-health", gated: false, pattern: new RegExp("healthkit|hkworkout|hkliveworkout|workoutkit|hkquery|hkobserver|hkanchored|hksamplequery|hkhealthstore|hksample|hkquantity|hkcategor|hkstatistic|hkactivit|health\\s*(permission|data|store)|workout\\s*(session|builder|recovery|mirror|build)") },
  { skill: "axiom-payments", gated: false, pattern: new RegExp("apple\\s*pay|pkpayment|pkpaymentauthorization|passkit|\\bpkpass\\b|wallet\\s*pass|tap\\s*to\\s*pay|orders?\\s*in\\s*wallet|merchant\\s*(id|capabilit|identifier)|payment\\s*(request|network|method)|postergeneric|poster\\s*generic|featuredactions|featured\\s*actions?\\b.{0,30}pass|pass\\b.{0,30}featured\\s*actions?|pass\\s*designer|pkpasstemplate|\\bbuildpass\\b|customerengagement|codabar|pkbarcodeformat") },
  { skill: "axiom-design", gated: false, pattern: new RegExp("human interface|hig\\b|liquid glass|glass\\s*[-]?\\s*effect\\b|glasseffectcontainer|glasseffectlayer|sf symbol|symbol.{0,5}(effect|variablevalue|render)|typography.{0,10}(ios|swift|app)|design.{0,5}(system|pattern|token)|app.{0,5}(entry|launch|onboard)|authentication.{0,5}(flow|screen|ui)|concentric.{0,10}(corner|rectangle)|corner.{0,12}concentric") },
  { skill: "axiom-uikit", gated: false, pattern: new RegExp("uikit|uiview\\b|uiviewcontroller|auto\\s*layout|nslayoutconstraint|uiviewrepresentable|uihostingcontroller|combine\\b.{0,10}(publisher|subscriber|sink|assign)|textkit|nstextlayoutmanager|uilabel|uitableview|uicollectionview|pencilkit|pkcanvasview|pktoolpicker|pkdrawing|apple\\s*pencil|paperkit|papermarkup|uicornerconfiguration|cornerconfiguration|encoderestorablestate") },
  { skill: "axiom-swift", gated: false, pattern: new RegExp("noncopyable|~copyable|consuming\\s+func|borrowing\\s+func|transferable\\b|draggable|dropdestinat|deep\\s*link.{0,5}debug|swift.{0,5}(idiom|modern|pattern|style|convention)") },
  { skill: "axiom-location", gated: false, pattern: new RegExp("core\\s*location|cllocation|clmonitor|clgeocoder|mapkit|mkmap|mkannotation|mkdirection|geofenc|region\\s*monitor|significant.{0,5}location|clauthorization|location.{0,5}(service|permiss|track|updat|manag|accura)|clbodyidentifiable|heading(orientation|body)|(compass|magnetic)\\s*heading|trueheading|pointofinterest(category|filter)") },
  { skill: "axiom-security", gated: false, pattern: new RegExp("keychain|secitem|seckey|secaccess|passkey.{0,5}(implement|add|creat|auth)|code\\s*sign|provisioning\\s*profile|certificate.{0,10}(sign|identity|distribut)|encrypt.{0,10}(data|file|aes|chacha)|cryptokit|secureenclave|app\\s*attest|dcappattest|devicecheck|prompt\\s*injection|secur.{0,25}(agentic|ai\\s*agent|llm|ai\\s*feature)|agentic.{0,25}(secur|risk|threat)|ontoolcall|historytransform|authenticationpolicy|lock.{0,3}screen.{0,20}(intent|siri)") },
  { skill: "axiom-apple-docs", gated: false, pattern: new RegExp("ios (19|2[0-9])|does.*ios.*exist|current.*ios|which ios|what.*ios.*version|wwdc.{0,5}(session|video|transcript|20\\d\\d)") },
  { skill: "axiom-xcode-mcp", gated: false, pattern: new RegExp("xcode\\s*mcp|mcpbridge|xcrun\\s*mcp|xcode.{0,5}(read|build|test|preview).{0,10}mcp") },
  { skill: "axiom-tools", gated: false, pattern: new RegExp("device\\s*hub|\\bdevicectl\\b|(control|drive|manage).{0,25}(simulator|device).{0,20}without.{0,10}xcode|(simulator|device).{0,20}without.{0,10}xcode\\s*(run|open|is|be)") },
];

/**
 * Match router skills for a user prompt, preserving Python hook semantics:
 * length gate, 2000-char scan, recall-favoring non-iOS gate, rule order,
 * per-skill dedup, top-three cap.
 */
export function matchPromptRoutes(prompt: string): string[] {
  if (!prompt || prompt.length < MIN_PROMPT_LENGTH) return [];

  const promptLower = prompt.slice(0, PROMPT_SCAN_LIMIT).toLowerCase();
  const nonIos = NON_IOS_KEYWORD.test(promptLower) && !IOS_SIGNAL.test(promptLower);

  const matches: string[] = [];
  for (const rule of ROUTE_RULES) {
    if (rule.gated && nonIos) continue;
    if (rule.dedup && matches.includes(rule.dedup)) continue;
    // Reset lastIndex for any global regex safety (patterns are non-global).
    rule.pattern.lastIndex = 0;
    if (!rule.pattern.test(promptLower)) continue;
    matches.push(rule.skill);
    if (matches.length >= MAX_MATCHES) break;
  }
  return matches;
}

/**
 * Exact additionalContext wording from the Claude UserPromptSubmit hook,
 * or null when nothing matched.
 */
export function routingContext(prompt: string): string | null {
  const matches = matchPromptRoutes(prompt);
  if (matches.length === 0) return null;
  if (matches.length === 1) {
    return `Axiom: This prompt matches \`${matches[0]}\`. Invoke it before responding.`;
  }
  const skillList = matches.map((s) => `\`${s}\``).join(", ");
  return `Axiom: This prompt matches: ${skillList}. Invoke the most relevant one(s) before responding.`;
}
