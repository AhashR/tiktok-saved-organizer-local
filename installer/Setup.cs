using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Collections.Generic;

internal static class Setup
{
    static readonly string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TikTokSavedOrganizerLocal");
    static readonly string Target=Path.Combine(Root,"extension");
    sealed class Browser
    {
        public string Name,Exe,Url;
        public Browser(string n,string e,string u){Name=n;Exe=e;Url=u;}
        public override string ToString(){return Name;}
    }
    static List<Browser> FindBrowsers()
    {
        var list=new List<Browser>();
        string pf=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),x86=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach(var b in new[]{new Browser("Google Chrome",Path.Combine(pf,@"Google\Chrome\Application\chrome.exe"),"chrome://extensions/"),new Browser("Brave",Path.Combine(pf,@"BraveSoftware\Brave-Browser\Application\brave.exe"),"brave://extensions/"),new Browser("Microsoft Edge",Path.Combine(x86,@"Microsoft\Edge\Application\msedge.exe"),"edge://extensions/"),new Browser("Google Chrome",Path.Combine(local,@"Google\Chrome\Application\chrome.exe"),"chrome://extensions/"),new Browser("Brave",Path.Combine(local,@"BraveSoftware\Brave-Browser\Application\brave.exe"),"brave://extensions/")})
            if(File.Exists(b.Exe)&&!list.Exists(x=>x.Name==b.Name))list.Add(b);
        return list;
    }
    static void Extract(string folder)
    {
        Directory.CreateDirectory(folder);
        string prefix=Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
        using(Stream payload=Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload"))
        {
            if(payload==null)throw new InvalidDataException("Installer payload is missing.");
            using(var zip=new ZipArchive(payload,ZipArchiveMode.Read,false))
            {
                foreach(var entry in zip.Entries)
                {
                    string path=Path.GetFullPath(Path.Combine(folder,entry.FullName.Replace('/',Path.DirectorySeparatorChar)));
                    if(!path.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("Invalid archive path.");
                    if(String.IsNullOrEmpty(entry.Name)){Directory.CreateDirectory(path);continue;}
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    using(Stream input=entry.Open())using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(output);
                }
            }
        }
        foreach(string required in new[]{"manifest.json","dashboard.html","dashboard.mjs","popup.html","popup.mjs","popup.css","i18n.mjs","content.js","model-worker.mjs","archive.mjs",@"vendor\transformers.min.js",@"vendor\ocr\worker.min.js"})
            if(!File.Exists(Path.Combine(folder,required)))throw new InvalidDataException("Missing extension component: "+required);
    }
    static void Install()
    {
        Directory.CreateDirectory(Root);
        string stage=Path.Combine(Root,"stage-"+Guid.NewGuid().ToString("N"));
        string backup=Path.Combine(Root,"previous-"+Guid.NewGuid().ToString("N"));
        bool moved=false;
        try
        {
            Extract(stage);
            if(Directory.Exists(Target)){Directory.Move(Target,backup);moved=true;}
            try{Directory.Move(stage,Target);}catch{if(moved&&!Directory.Exists(Target))Directory.Move(backup,Target);throw;}
            if(moved){try{Directory.Delete(backup,true);}catch{/* old files remain for recovery */}}
        }finally{if(Directory.Exists(stage)){try{Directory.Delete(stage,true);}catch{}}}
    }
    [STAThread]
    static int Main(string[] args)
    {
        if(args.Length==1&&args[0]=="--self-test")
        {
            string p=Path.Combine(Path.GetTempPath(),"TikTokOrganizerInstallerTest-"+Guid.NewGuid().ToString("N"));
            try{Extract(p);return 0;}catch{return 1;}finally{try{if(Directory.Exists(p))Directory.Delete(p,true);}catch{}}
        }
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        var form=new Form{Text="TikTok Saved Organizer Local — Setup",Width=650,Height=510,StartPosition=FormStartPosition.CenterScreen,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,Font=new Font("Segoe UI",10),BackColor=Color.FromArgb(245,248,246)};
        var title=new Label{Text="Install Saved Organizer",Left=26,Top=22,Width=570,Height=42,Font=new Font("Segoe UI",22,FontStyle.Bold),ForeColor=Color.FromArgb(21,59,46)};
        var info=new Label{Text="Private, on-device TikTok analysis. No AI account, local helper or administrator access is required. This preview is installed as an unpacked browser extension.",Left=28,Top=71,Width=580,Height=69};
        var selectLabel=new Label{Text="Choose your browser",Left=28,Top=149,Width=500,Height=24};
        var select=new ComboBox{Left=28,Top=177,Width=330,DropDownStyle=ComboBoxStyle.DropDownList};
        foreach(var b in FindBrowsers())select.Items.Add(b);
        if(select.Items.Count>0)select.SelectedIndex=0;
        var install=new Button{Text=Directory.Exists(Target)?"Update & open extensions":"Install & open extensions",Left=28,Top=222,Width=280,Height=40,BackColor=Color.FromArgb(23,105,78),ForeColor=Color.White,FlatStyle=FlatStyle.Flat};
        var copy=new Button{Text="Copy extension folder",Left=321,Top=222,Width=270,Height=40,Enabled=false};
        var instructions=new Label{Text="After installation:\r\n1. In your browser, enable Developer mode.\r\n2. Choose Load unpacked and select the installed extension folder.\r\n3. Pin Saved Organizer. Click its icon and choose Open dashboard.\r\n4. On an individual TikTok post, the icon also offers Capture visible frame.\r\n\r\nUpdates use the same folder. Reload the existing unpacked extension instead of deleting it.",Left=28,Top=279,Width=580,Height=155};
        var status=new Label{Text=Directory.Exists(Target)?"Existing installation detected. Update, then reload the extension in your browser.":"Ready. Files will be installed in your local user profile.",Left=28,Top=438,Width=585,Height=27,ForeColor=Color.FromArgb(23,105,78)};
        form.Controls.AddRange(new Control[]{title,info,selectLabel,select,install,copy,instructions,status});
        copy.Click+=(s,e)=>{Clipboard.SetText(Target);status.Text="Extension folder copied. Paste it into the Load unpacked dialog.";};
        install.Click+=(s,e)=>{
            install.Enabled=false;status.Text="Extracting local extension files...";form.Refresh();
            try{
                Install();copy.Enabled=true;Clipboard.SetText(Target);
                status.Text="Files installed. Folder copied to clipboard.";
                var b=select.SelectedItem as Browser;
                if(b!=null)Process.Start(new ProcessStartInfo(b.Exe,b.Url){UseShellExecute=true});
                else Process.Start(new ProcessStartInfo("explorer.exe","\""+Target+"\""){UseShellExecute=true});
                MessageBox.Show(form,"Installation files are ready.\r\n\r\nEnable Developer mode in your browser and choose Load unpacked. Paste the copied folder path:\r\n"+Target+"\r\n\r\nFor updates, reload the existing extension.","Complete browser installation",MessageBoxButtons.OK,MessageBoxIcon.Information);
            }catch(Exception ex){status.Text="Installation failed.";MessageBox.Show(form,ex.Message,"Installation failed",MessageBoxButtons.OK,MessageBoxIcon.Error);}
            finally{install.Enabled=true;}
        };
        Application.Run(form);return 0;
    }
}

