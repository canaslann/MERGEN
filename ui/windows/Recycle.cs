using System;
using System.IO;
using System.Runtime.InteropServices;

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

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length != 1 || !args[0].StartsWith(@"\\?\",StringComparison.Ordinal)) return 1;
            string path = args[0].Substring(4);
            if (path.Length >= 260 || path.Length<4 || path[1]!=':' ||
                new DriveInfo(path.Substring(0,3)).DriveType!=DriveType.Fixed ||
                !File.Exists(path) || (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0) return 1;
            var iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
            IShellItem item;
            SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item);
            var type = Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09"),true);
            var op = (IFileOperation)Activator.CreateInstance(type);
            // FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE | FOF_NOERRORUI | FOF_SILENT.
            // Never retry with a permanent delete.
            op.SetOperationFlags(0x80000 | 0x100000 | 0x400 | 4);
            op.DeleteItem(item,IntPtr.Zero);
            op.PerformOperations();
            bool aborted;
            op.GetAnyOperationsAborted(out aborted);
            return aborted || File.Exists(path) ? 1 : 0;
        }
        catch (Exception) { return 1; }
    }
}
