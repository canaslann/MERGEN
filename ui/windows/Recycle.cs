using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

// Separate STA process so the worker retains its directory locks throughout.
// IFileOperation vtable order follows shobjidl_core.h. Unused slots are placeholders.
static class Recycle
{
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {}
    [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOperation
    {
        void Advise(); void Unadvise(); void SetOperationFlags(uint flags);
        void SetProgressMessage(); void SetProgressDialog(); void SetProperties(); void SetOwnerWindow();
        void ApplyPropertiesToItem(); void ApplyPropertiesToItems();
        void RenameItem(); void RenameItems(); void MoveItem(); void MoveItems(); void CopyItem(); void CopyItems();
        void DeleteItem(IShellItem item, IntPtr sink);
        void DeleteItems(); void NewItem();
        void PerformOperations();
        void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)]out bool aborted);
    }
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, PreserveSig=false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid,
                                                  out IShellItem item);

    static bool Exists(string path) { return File.Exists(path) || Directory.Exists(path); }

    // The bin keeps "$Rxxxxxx" with the content and "$Ixxxxxx" with the size,
    // the time and the original path. Take back the latest item of this path.
    static int Restore(string path)
    {
        if (Exists(path)) return 1;
        string bin = Path.Combine(path.Substring(0,3),"$Recycle.Bin",WindowsIdentity.GetCurrent().User.Value);
        string best = null;
        long latest = -1;
        foreach (string file in Directory.GetFiles(bin,"$I*"))
        {
            byte[] info;
            try { info = File.ReadAllBytes(file); }
            catch (IOException) { continue; }
            catch (UnauthorizedAccessException) { continue; }
            if (info.Length < 28) continue;
            int start = BitConverter.ToInt64(info,0)==2 ? 28 : 24;
            string name = Encoding.Unicode.GetString(info,start,(info.Length-start)/2*2);
            int end = name.IndexOf('\0');
            if (end >= 0) name = name.Substring(0,end);
            long time = BitConverter.ToInt64(info,16);
            if (time <= latest || !name.Equals(path,StringComparison.OrdinalIgnoreCase)) continue;
            if (!Exists(Content(file))) continue;
            best = file;
            latest = time;
        }
        if (best == null || !Directory.Exists(Path.GetDirectoryName(path))) return 1;
        string content = Content(best);
        if (Directory.Exists(content)) Directory.Move(content,path);
        else File.Move(content,path);
        try { File.Delete(best); } catch (IOException) { }
        return Exists(path) ? 0 : 1;
    }
    static string Content(string info)
    {
        return Path.Combine(Path.GetDirectoryName(info),"$R"+Path.GetFileName(info).Substring(2));
    }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            bool restore = args.Length == 2 && args[0] == "--restore";
            if (args.Length != (restore ? 2 : 1) || !args[args.Length-1].StartsWith(@"\\?\",StringComparison.Ordinal)) return 1;
            string path = args[args.Length-1].Substring(4);
            if (path.Length >= 260 || path.Length<4 || path[1]!=':' ||
                new DriveInfo(path.Substring(0,3)).DriveType!=DriveType.Fixed) return 1;
            if (restore) return Restore(path);
            if (!Exists(path) || (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0) return 1;
            var iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
            IShellItem item;
            SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item);
            var type = Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09"),true);
            var op = (IFileOperation)Activator.CreateInstance(type);
            // FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE | FOF_NOERRORUI | FOF_SILENT,
            // and FOF_WANTNUKEWARNING: Windows asks if the bin cannot hold it.
            // Never retry with a permanent delete.
            op.SetOperationFlags(0x80000 | 0x100000 | 0x4000 | 0x400 | 4);
            op.DeleteItem(item,IntPtr.Zero);
            op.PerformOperations();
            bool aborted;
            op.GetAnyOperationsAborted(out aborted);
            return aborted || File.Exists(path) || Directory.Exists(path) ? 1 : 0;
        }
        catch (Exception) { return 1; }
    }
}
