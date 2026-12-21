# Diagnosing Fetchly

The desktop app reports errors through localized dialogs, queue states, Settings and notifications.
There is no central application log. The local server's exception handler reports the matched
route and the error name. It does not print the request body, headers or full exception.

- If the download list cannot be read or a damaged list cannot be preserved, startup stops before
  creating a queue. Check folder access and free space. Preserve the original file before repair.
- A conflict on resume means another job reserves the destination. Check the existing job before
  retrying. A job marked interrupted may still have a writer. Do not manually delete partial files.
- A browser request that cannot be confirmed can be closed again. Check the queue before resending.
- An installer verification failure leaves the previous tool in place. Resolve folder access or
  disk problems before trying the update again.

For bug reports include the Fetchly version, Windows version, language, action and a short
reproduction with a public test file. Redact personal names, directory paths, download addresses,
screenshots of private content and sign-in details. Never attach the app-data directory, pairing
data, browser storage, cookie files, raw process output or private URLs.
