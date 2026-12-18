This is a new project where I want to create an AI Agent to review Core Identity access that requires my approval. This agent must read all Pending Approvals from https://coreidentity.microsoft.com generate an HTML report that will be executed once a day.

I want this to be deterministic, meaning that I want to have a code that can be re-executed by an AI Agent that will run everyday but can avoid spending tokens where it's not necessary. I'm assuming we can have a code to do the work deterministic instead of having to use AI 100% of the time reviewing the same content over and over again so I want to have an AI agent that will check what matters, my intention is probably using an MCP like Playwright or an API if exist to extrat and review the data.

In the report I want it to highlight the following:

- If the request is for ANF-Kusto-Reader it must make sure the requester is following this Terms and Condititions:
"I acknowledge I am not working in these countries (China, Cuba, Iran, North Korea, Russia, Venezuela) I also acknowledge I am not a vendor (v-account) working outside of the United States"
You must use WorkIQ and review their organization structure (What is their Org Structure, to who they report and a graphical representation of the Org chart). Most of the time, specially for v-accounts (which means accounts that starts with v-) you may not be able to find if they are outside of US or not. For these cases I want you to highlight in the report so it can be clear to me for not do a mistake and give access to who shouldn't have access.
For FTE requests from Customer Support Service (CSS), ACE and other FTEs that are not under "Jean Ghanem (jeanghanem@microsoft.com)" organization, I want it to be in a sort of yellow mode for my review.
For FTE under "Jean Ghanem (jeanghanem@microsoft.com)", you can highlight them in a green mode, so I know I can give the access, without a deep review.
For any v-account (accounts that start with v-), mark them as red, so I know I need to double check them with more attention.

- if the request is for ANF-BillingData-Reader and the requester is reporting to "Paulo Costa (pmarques@microsoft.com)" where most of them are from NetApp and they have a b- account, I want you to mark as yellow for review and I need to clearly see the business justification of the request. For anyone else, mark as red for my attention.

For all the requests I want them to have a easy link so I can click and review their org chart, I know we have something called in our Outlook and Teams, Org Explorer I want you to give me a link that would directly point me to that view so I can double check where the requester is working in Microsoft.