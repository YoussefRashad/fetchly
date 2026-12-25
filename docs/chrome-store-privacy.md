# Fetchly privacy policy for the Chrome Web Store edition

This policy covers the Fetchly Chrome Web Store package, version 0.1.0.3. The unpacked GitHub edition has separate permissions and behavior described in the [project documentation](https://github.com/YoussefRashad/fetchly#the-extension-chrome-and-edge).

## What the extension does

Fetchly sends a link you select to the Fetchly desktop app running on the same PC. You can review the request in the app. Use this feature only for material you have permission to download.

- On supported HTTP and HTTPS pages, the extension checks the size and position of video elements locally to place a button and show status messages. The store edition runs in the top page and does not scan browser network requests.
- Clicking the button selects the page address. Choosing the context menu selects a link or media address. Addresses can contain private information, including query parameters. Avoid sharing sensitive links. Website and tab information is used locally to validate the request. The link handoff includes the selected URL and action type. It excludes browser cookies, the page title, referring address, browser user-agent field and detected stream lists.
- Pairing uses a one-time code and browser label. The extension stores the pairing credential, connection port, pairing identifier, label, app version and pairing time in its local IndexedDB. It uses the pairing to authenticate and exchange connection and request status with Fetchly over the local loopback interface.

## Storage and sharing

The extension does not keep a browsing history or a list of selected URLs. It sends requests to the local desktop app. It has no analytics, advertising, data resale or developer-operated collection server. The desktop app can contact the selected site and its hosting providers to inspect the link before you confirm a download. Those providers receive normal network request information such as your IP address. The desktop app may save job information and files on your PC.

Use **Unpair** in the popup to remove the local pairing. If the desktop app was unavailable, also remove the browser under its Browser settings. Removing the extension clears its local storage. Manage download records and saved files separately in the desktop app.

## Limited use and contact

Fetchly's use of information received from Google APIs complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including the Limited Use requirements. Data is used solely for the user-facing handoff and its operation and security.

For questions, use [Fetchly support](https://github.com/YoussefRashad/fetchly/issues). Issues are public. Omit personal data, private links, cookies and pairing information.
