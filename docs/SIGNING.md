# Code signing

Chrome and SmartScreen warn about programs that aren't signed or that few people have downloaded. The build is ready to sign
the installer, both add-ons and the mouse helper. Without the settings below it builds them unsigned.

## Which one to get: Azure Artifact Signing (used to be Trusted Signing)

- A Basic account is a paid monthly plan; see [Microsoft's prices](https://azure.microsoft.com/pricing/details/artifact-signing/). There is no key or USB stick to look after.
- Private persons can only get it in the United States and Canada, and need a paid Azure subscription whose billing account is
  of the type "Individual". The name and address there must match a government ID.
- It isn't instant trust: warnings fade as signed downloads add up. The reputation then carries over to new versions.

SignPath Foundation is free, but asks for a project that is already known and has no closed-source parts
([conditions](https://signpath.org/terms.html)). Worth applying for once people use the suite. An ordinary OV certificate also
works, usually costs more per year, and comes on a hardware key that GitHub Actions can't reach unless the seller hosts it.

## Switching it on

Azure Artifact Signing, in the repository's Settings > Secrets and variables > Actions:

| Kind | Name |
| --- | --- |
| Variable | `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_PROFILE` |
| Secret | `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` |

A certificate file instead: secrets `SIGN_PFX` (the .pfx as base64) and `SIGN_PFX_PASSWORD`.

The next push signs everything; nothing in the code changes.
