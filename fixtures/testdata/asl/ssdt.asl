/*
 * Example ACPI SSDT patch for device power control.
 */
#include "common.asl"
#define MAX_ROWS 0x10

DefinitionBlock ("", "SSDT", 2, "CUSTOM", "DEMO", 0x00000001)
{
    External (\_SB.PCI0.LPC0.EC0.HKEY.STTI, PkgObj)
    External (\_SB.PCI0.LPC0.EC0.HKEY.STTS, PkgObj)
    External (\_SB.PCI0.LPC0.EC0, DeviceObj)

    Scope (\_SB.PCI0.LPC0.EC0)
    {
        OperationRegion (ECOR, EmbeddedControl, 0x00, 0xFF)
        Field (ECOR, ByteAcc, Lock, Preserve)
        {
            Offset (0x20),
            TEMP,   8,
            FAN0,   16,
        }

        Name (CFG0, Package (0x02)
        {
            "balanced",
            Buffer (0x04) { 0x01, 0x02, 0x03, 0x04 }
        })

        // Validate table layout and apply performance target
        Method (RBST, 1, Serialized)
        {
            If ((!CondRefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTI) || !CondRefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTS)))
            {
                Return (Zero)
            }

            If ((ObjectType (\_SB.PCI0.LPC0.EC0.HKEY.STTI) != 0x04))
            {
                Return (Zero)
            }

            Local0 = Zero
            Local1 = SizeOf (\_SB.PCI0.LPC0.EC0.HKEY.STTS)
            Local3 = 0xFFFFFFFF
            While ((Local0 < Local1))
            {
                If ((Arg0 == One))
                {
                    Local3 = Local0
                    Break
                }
                ElseIf ((Arg0 == Ones))
                {
                    Continue
                }
                Else
                {
                    Local0++
                }
            }

            Return (Local3)
        }
    }

    Device (PWR0)
    {
        Name (_HID, EISAID ("PNP0C0C"))
        Name (_CRS, ResourceTemplate ()
        {
            Memory32Fixed (ReadWrite, 0xFED00000, 0x00001000)
        })
    }
}
