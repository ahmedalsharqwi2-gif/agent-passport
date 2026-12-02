# Video script v2 (SUPERSEDED: the final script is docs/video/FINAL_SCRIPT.md, 112.9 s, nine scenes)
Target 112 s. Ahmed narrates in Egyptian Arabic, voice only. English subtitles are burned in. The Arabic below is a DRAFT: change anything you do not say naturally. Do not read it before you are happy with it.

## 0-10 s  (Screen: home page)
AR: الـ AI agents بقت بتكلم خدمات حقيقية. بس الخدمة تعرف منين إن الـ agent ده مسموحله يطلب؟ AgentPassport طبقة ثقة مفتوحة المصدر بتحل المشكلة دي.
EN subtitle: AI agents now call real services. But how does a service know the agent is allowed to ask? AgentPassport is an open trust layer for that.

## 10-22 s  (Screen: architecture / manifests)
AR: الـ agent معاه مفتاحه الخاص. والـ issuer بيوقّع credential قصير لخدمة واحدة وصلاحيات محددة. وكل request بيتوقّع تاني، والخدمة نفسها بتتحقق منه على الدومين بتاعها.
EN subtitle: The agent holds its own key. An issuer signs a short credential for one service and named scopes. Every request is signed again, and the service checks it on its own origin.

## 22-38 s  (Screen: Real agent run, step 1)
AR: ده موديل لغة حقيقي، مش سيناريو متكتب. لقى خدمة السفر، وبحث عن رحلات أوروبا، واتسمحله. بعدين حاول يحجز، والخدمة رفضت.
EN subtitle: This is a real language model, not a script. It finds the travel service, searches EU trips, and is allowed. Then it tries to book, and the service denies it.

## 38-52 s  (Screen: approval card, then booking)
AR: الـ agent طلب مني كمالك. وافقت على رحلة واحدة بس. اتصدر credential جديد ضيق، والحجز تم. والرقم المرجعي تجريبي.
EN subtitle: The agent asks the owner. I approve one trip only. A new narrow credential is issued and the booking goes through. The reference is synthetic.

## 52-62 s  (Screen: revoke, then denied)
AR: بعدين عملت revoke. الـ agent جرّب تاني، والخدمة قالتله: الـ credential اتلغى.
EN subtitle: I revoke the credential. The agent tries again, and the service says: credential revoked.

## 62-74 s  (Screen: audit chain)
AR: كل قرار بيتسجل في سجل مترابط بالـ hash. لو غيّرت صف واحد، التحقق بيفشل. ده tamper-evident، مش tamper-proof.
EN subtitle: Every decision is in a hash-chained audit log. Change one row and verification fails. It is tamper-evident, not tamper-proof.

## 74-90 s  (Screen: terminal, third-party example)
AR: أي مطوّر يقدر يضيفه لخدمته في حوالي ستين سطر. تثبّت، وتثق في issuer، وتحدد الصلاحية، وتحمي endpoint. والتشغيل بيورّي المنع والسماح وإيقاف التكرار والإلغاء وسلامة السجل.
EN subtitle: A developer adds it to their own service in about sixty lines. Install, trust an issuer, declare a scope, protect an endpoint. The run shows deny, allow, replay blocked, revoked, and an intact audit chain.

## 90-104 s  (Screen: playground and two partner sites)
AR: الـ playground بيشغّل تلاتاشر اختبار: توقيع غلط، منتهي، خدمة غلط، تكرار، وprompt injection. وموقعين منفصلين، Travel و Documents، كل واحد بينفّذ القواعد بنفسه.
EN subtitle: The playground runs thirteen checks: bad signature, expired, wrong audience, replay, and a prompt injection. Two separate sites, Travel and Documents, enforce on their own.

## 104-112 s  (Screen: home page)
AR: AgentPassport. مفتوح المصدر، مجاني، وكل الـ demo بيانات تجريبية.
EN subtitle: AgentPassport. Open source, free to run, and every demo uses synthetic data.

Notes: keep each Arabic segment within its time slot, about 2.2 words per second. No brand names are spoken except AgentPassport. The real-model segment may show the model name on screen; Ahmed to decide whether to hide it.
