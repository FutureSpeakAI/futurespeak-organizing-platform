import {socialConfigured} from "./config";
import {providerFingerprint,providerStates} from "./operations";

/** Non-secret destinations; credential material stays in the operator's environment. */
export async function composerDestinations(){
  const states=await providerStates();
  const accounts:Record<string,string|undefined>={Bluesky:process.env.BLUESKY_DID,Mastodon:process.env.MASTODON_URL,Facebook:process.env.FACEBOOK_PAGE_ID,Instagram:process.env.INSTAGRAM_ACCOUNT_ID,LinkedIn:process.env.LINKEDIN_AUTHOR_URN,X:process.env.X_ACCOUNT_LABEL};
  const limits:Record<string,number>={Bluesky:300,Mastodon:500,Facebook:63206,Instagram:2200,LinkedIn:3000,X:280};
  return {destinations:Object.keys(limits).map(platform=>({
    platform,accountRef:"configured-default",destinationVersion:providerFingerprint(platform),
    label:accounts[platform]?`${platform}: ${accounts[platform]}`:`${platform}: configured server account (identity requires verification)`,
    configured:socialConfigured(platform),status:states.find(s=>s.name===platform)?.status||"unconfigured",
    capabilities:{text:true,image:platform==="Instagram",altText:false,scheduling:true,crops:platform==="Instagram",maxText:limits[platform]},
    limitations:[
      "One server-configured destination per platform; multiple accounts on the same platform are not supported in this release.",
      "Scheduling uses this installation's durable queue, not provider-native scheduling. Provider limits and permissions still apply.",
      ...(platform!=="Instagram"?["This adapter currently publishes text only. It rejects an attached image instead of silently dropping it."]:["Native image alt-text transmission is not supported by this adapter. The image description is appended visibly to the caption."]),
      ...(platform==="Facebook"?["Facebook Pages only; personal-profile auto-posting is not supported."]:[]),
      ...(platform==="Instagram"?["A professional account and a provider-fetchable image are required."]:[]),
      ...(platform==="Mastodon"?["The conservative text limit may differ from your server's policy."]:[]),
      ...(platform==="X"?["X uses weighted text limits and may require paid API access; the provider validates final eligibility."]:[]),
      ...(process.env.ALLOW_EXTERNAL_DELIVERY!=="true"?["External delivery is disabled; a saved draft or queued attempt is not publication."]:[]),
    ],
  }))};
}
