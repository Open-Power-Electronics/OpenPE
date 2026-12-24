// OpenPE contributors 2026 | CERN-OHL-W-2.0 | ASPI_4030S fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Box(1) = {-2,-1.62,0,0.95,3.24,0.3};
Box(2) = {1.05,-1.62,0,0.95,3.24,0.3};
Box(3) = {-2,-2,0.3,4,4,2.64};
Cylinder(4) = {0,0,2.94,0,0,0.06,1.83};
Save "enclosure.step";
