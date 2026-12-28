# Installing it on a server of your own

You need a phone or a computer, a bank card for Oracle to check who you are, and about 45 minutes. Everything here is free, unless you turn on something that says otherwise.

Any server with Ubuntu 24.04 or newer works. If you have one, start at step 3.

## 1. An Oracle account

Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). Two things matter:

- **Home region.** Choose one near you. It cannot be changed later, and the free server has to be in it.
- **Idle servers.** Oracle [takes back free servers that do almost nothing](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm#compute__idleinstances), and this app does almost nothing. Oracle says this about accounts that use only its Always Free offer. Upgrading to Pay As You Go keeps the free amounts free, but a mistake can then cost money, so set a budget alert if you do. If you do not upgrade, set up the backups below.

## 2. The server

In the Oracle console: **Compute**, **Instances**, **Create instance**.

| Setting | Choose |
|---|---|
| Image | Canonical Ubuntu 24.04 |
| Shape | `VM.Standard.A1.Flex` with 1 OCPU and 6 GB, or `VM.Standard.E2.1.Micro`. Both say "Always Free-eligible" |
| Networking | Leave as it is, with a public IPv4 address |
| SSH keys | **Generate a key pair**, and save the private key |

If it says "out of capacity", try the other shape, or try again later. It is common.

When it says **Running**, copy its public IP address. Then, on your computer, open Terminal (on Windows, PowerShell) and connect:

```
ssh -i path/to/the-key-you-saved.key ubuntu@THE.IP.ADDRESS
```

On a Mac or Linux it may first want `chmod 600 path/to/the-key-you-saved.key`.

You do not have to open any port. The app is not reached that way.

## 3. The app

On the server:

```
curl -fsSL https://github.com/quentinhicks/stay/releases/latest/download/stay | sudo bash -s install
```

It stops twice for you, each time with a link to open:

1. **Tailscale**, which gives the server an address. Sign in, or make a free account.
2. **Funnel**, which lets that address be reached from anywhere. Press the button that allows it.

It ends with a link for choosing your password. Open it soon: until a password is chosen, that link is what opens your app. `sudo stay link` prints it again.

**Then do this once:** at [login.tailscale.com/admin/machines](https://login.tailscale.com/admin/machines), open the menu beside your server and choose **Disable key expiry**. Otherwise Tailscale signs the server out after some months, and the app loses its address.

### If you would rather it not be on the internet

The address is public, though every page but the sign-in asks for your password. To let in only devices that are signed in to your own Tailscale, put this before `bash` instead, and install Tailscale on each device:

```
curl -fsSL https://github.com/quentinhicks/stay/releases/latest/download/stay | sudo STAY_PRIVATE=yes bash -s install
```

## 4. Your devices

- **iPhone:** open the link in Safari, tap Share, then **Add to Home Screen**. Sign in once more from the icon.
- **Android:** open it in Chrome, then choose **Install app** in the menu.
- **Windows:** install `STAYSetup.exe` from [the latest release](https://github.com/quentinhicks/stay/releases/latest) and paste the link into it. Windows does not know who made it and says so: choose **More info**, then **Run anyway**.
- **Mac, or anything else:** open it in a browser.

Each device signs in once.

## 5. Connect what you want

In the app, **Settings**, then **Connections**. None of it is needed to start.

- **Claude API key**, from [platform.claude.com](https://platform.claude.com). It judges photo gates and answers in the field on Now. Anthropic bills you for what it uses, and you can set a spending limit there.
- **Google Calendar.** To show it, paste your calendar's secret iCal address.
- **Beeminder**, only if you want missed gates to cost money.

## Updates

They install themselves at night. A version is offered only after it was installed and used in a test, your data is copied before it starts, and if it does not start on your server the old one comes back with your data.

```
sudo stay status         # is it running, is it up to date
sudo stay update         # now, instead of tonight
sudo stay updates off    # only when you say so
sudo stay back           # the version before, and the data as it was then
```

An update runs whatever the author released, on your server, with no one asking you. If you would rather read a version before it runs, turn updates off.

## Backups

The app keeps a copy of its database for each of the last 14 days, on the server. If the server is lost, so are they. Do at least one of these.

**One file, by hand.** `sudo stay backup` puts everything in one file. Copy it to your computer, and keep it private, because it is not encrypted:

```
scp -i path/to/the-key-you-saved.key ubuntu@THE.IP.ADDRESS:stay-*.tar.gz .
```

`sudo stay restore <file>` puts it back, also on a new server.

**Backups somewhere else, by itself.** Encrypted, every 6 hours, in a bucket. Oracle's free one is enough:

1. In the Oracle console, **Storage**, **Buckets**, **Create bucket**. Open it and note its **Namespace**.
2. Open your profile (top right), **User settings**, **Customer secret keys**, **Generate secret key**. Copy the secret now, because it is shown once. The access key is in the list.
3. On the server, `sudo stay backups on`. The bucket's address is
   `https://NAMESPACE.compat.objectstorage.REGION.oraclecloud.com/BUCKET`, where REGION is like `us-ashburn-1`.
4. **Write down the password it prints**, somewhere other than the server. Nothing can open the backups without it.

A bucket in the same Oracle account goes when the account goes. One at another provider is safer, and any that speaks S3 works.

To move to a new server: install the app there, run `sudo stay backups on` with the same answers and that password, then `sudo stay backups restore`.

## When something is wrong

| | |
|---|---|
| It does not open | `sudo stay status`, then `sudo stay logs` |
| "Tailscale is not connected" | `sudo tailscale up`, then `sudo stay address` |
| Forgotten password | `sudo stay password` prints a new link. Your data is not affected |
| The days or hours are off | In the app, Settings, then Display: the timezone |
| Take it all off | `sudo stay uninstall`. It says how to delete your data too |

## What your server talks to

GitHub, for new versions. Tailscale, for its address. Whatever you connect yourself: Google, Anthropic, Beeminder, Pushover. If you search for a place, OpenStreetMap. The pages in your browser get a font from Google and part of the phone layout from jsDelivr. Nothing goes to whoever wrote the app.
